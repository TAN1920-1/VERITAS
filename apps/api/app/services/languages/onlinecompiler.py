"""OnlineCompiler.io execution adapter (production code-execution backend).

Production (Render) has no Docker daemon, so student code is executed by the
hosted OnlineCompiler.io runner through its synchronous endpoint::

    POST {base}/api/run-code-sync/
    Authorization: <api key>
    Content-Type: application/json
    {"compiler": "<compiler-id>", "code": "...", "input": "..."}

This module is a drop-in replacement for the Docker adapters in
:mod:`app.services.languages.runner`: it returns the same
:class:`~app.services.languages.runner.ExecutionOutcome` / ``SqlOutcome`` shapes
so the routers, the attempt grader and the hidden-test logic stay unchanged.

Two guarantees matter for production:

* the API key is read **only** here on the server — it is never sent to the
  browser; and
* a provider failure returns an ``infrastructure_error`` result. It never falls
  back to the Docker sandbox.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any, Dict, List, Optional

import httpx

from app.core.config import get_settings
from app.services.languages.registry import LanguageSpec
from app.services.languages.runner import (
    ExecutionOutcome,
    ProgramTestResult,
    SqlOutcome,
    _normalise_output,
    _truncate,
)

_RUN_SYNC_PATH = "/api/run-code-sync/"
_DEFAULT_BASE_URL = "https://api.onlinecompiler.io"

# Provider limits (see OnlineCompiler.io docs): a run may take at most 30s and
# there is a per-account ceiling on concurrent runs, so test cases are executed
# with a small, bounded amount of parallelism.
_PROVIDER_MAX_TIME_LIMIT = 30
_MAX_CONCURRENCY = 4


class OnlineCompilerError(Exception):
    """A failed OnlineCompiler.io request.

    ``kind`` is one of ``auth``, ``unavailable``, ``bad_request`` or ``error``
    and is used to produce a stable, non-secret-bearing message for the client.
    """

    def __init__(self, message: str, *, kind: str = "error") -> None:
        super().__init__(message)
        self.kind = kind


# ---------------------------------------------------------------------------
# HTTP transport
# ---------------------------------------------------------------------------


def _base_url() -> str:
    settings = get_settings()
    return (settings.ONLINECOMPILER_BASE_URL or _DEFAULT_BASE_URL).strip().rstrip("/") or _DEFAULT_BASE_URL


def _api_key() -> str:
    return (get_settings().ONLINECOMPILER_API_KEY or "").strip()


def _time_limit(spec: LanguageSpec) -> int:
    settings = get_settings()
    base = spec.timeout_seconds or settings.SANDBOX_TIMEOUT_SECONDS
    return max(1, min(int(base), _PROVIDER_MAX_TIME_LIMIT))


def _detail_from_response(response: httpx.Response) -> str:
    try:
        body = response.json()
        if isinstance(body, dict):
            for key in ("error", "message", "detail"):
                value = body.get(key)
                if isinstance(value, str) and value.strip():
                    return value.strip()
    except Exception:  # noqa: BLE001 - fall back to raw text
        pass
    text = (response.text or "").strip()
    return text[:500]


async def _run_sync(
    compiler: str,
    code: str,
    stdin: str = "",
    *,
    time_limit: Optional[int] = None,
) -> Dict[str, Any]:
    """Call the synchronous endpoint once and return the decoded JSON body."""
    key = _api_key()
    if not key:
        raise OnlineCompilerError(
            "OnlineCompiler.io is not configured: set ONLINECOMPILER_API_KEY on the API host.",
            kind="auth",
        )

    payload: Dict[str, Any] = {"compiler": compiler, "code": code, "input": stdin or ""}
    if time_limit:
        payload["time_limit"] = int(time_limit)

    settings = get_settings()
    try:
        async with httpx.AsyncClient(
            base_url=_base_url(),
            timeout=settings.ONLINECOMPILER_TIMEOUT_SECONDS,
        ) as client:
            response = await client.post(
                _RUN_SYNC_PATH,
                json=payload,
                headers={"Authorization": key, "Content-Type": "application/json"},
            )
    except httpx.TimeoutException as exc:
        raise OnlineCompilerError(
            "OnlineCompiler.io did not respond before the request timed out.",
            kind="unavailable",
        ) from exc
    except httpx.HTTPError as exc:
        raise OnlineCompilerError(
            f"OnlineCompiler.io is unreachable: {exc.__class__.__name__}.",
            kind="unavailable",
        ) from exc

    if response.status_code in (401, 403):
        raise OnlineCompilerError(
            "OnlineCompiler.io rejected the API key (authentication failed).",
            kind="auth",
        )
    if response.status_code == 429:
        raise OnlineCompilerError(
            "OnlineCompiler.io rate limit exceeded. Try again shortly.",
            kind="unavailable",
        )
    if response.status_code >= 500:
        raise OnlineCompilerError(
            f"OnlineCompiler.io is unavailable (HTTP {response.status_code}).",
            kind="unavailable",
        )
    if response.status_code == 400:
        raise OnlineCompilerError(
            f"OnlineCompiler.io rejected the request: {_detail_from_response(response)}",
            kind="bad_request",
        )
    if response.status_code != 200:
        raise OnlineCompilerError(
            f"OnlineCompiler.io returned HTTP {response.status_code}.",
            kind="error",
        )

    try:
        body = response.json()
    except Exception as exc:  # noqa: BLE001 - malformed payload
        raise OnlineCompilerError(
            "OnlineCompiler.io returned an invalid response.",
            kind="error",
        ) from exc
    if not isinstance(body, dict):
        raise OnlineCompilerError("OnlineCompiler.io returned an unexpected response.", kind="error")
    return body


# ---------------------------------------------------------------------------
# Response mapping
# ---------------------------------------------------------------------------


def _parse_time(value: Any) -> float:
    try:
        return round(float(value), 3)
    except (TypeError, ValueError):
        return 0.0


def _parse_memory(value: Any) -> Optional[int]:
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


def _infrastructure_error(message: str, tests_total: int) -> ExecutionOutcome:
    return ExecutionOutcome(
        status="infrastructure_error",
        exit_code=-1,
        stdout="",
        stderr=message,
        execution_time=0.0,
        passed=False,
        tests_total=tests_total,
    )


def _program_status(spec: LanguageSpec, data: Dict[str, Any]) -> str:
    exit_code = int(data.get("exit_code") or 0)
    if exit_code == 124:
        return "timeout"
    if exit_code == 0 and (data.get("status") or "").lower() in ("", "success"):
        return "completed"
    return "error"


def _compile_failure(spec: LanguageSpec, exit_code: int, stdout: str, stderr: str) -> bool:
    """Best-effort detection of a compilation failure for compiled languages.

    The provider returns compilation errors on ``error`` with no ``output``; a
    runtime failure usually still produces some output first.
    """
    return bool(spec.requires_compilation and exit_code != 0 and not stdout.strip() and stderr.strip())


def _outcome_from_single(spec: LanguageSpec, data: Dict[str, Any]) -> ExecutionOutcome:
    settings = get_settings()
    exit_code = int(data.get("exit_code") or 0)
    stdout = data.get("output") or ""
    stderr = data.get("error") or ""
    compile_failed = _compile_failure(spec, exit_code, stdout, stderr)
    stdout = _truncate(stdout, settings.SANDBOX_MAX_OUTPUT_BYTES)
    stderr = _truncate(stderr, settings.SANDBOX_MAX_OUTPUT_BYTES)
    return ExecutionOutcome(
        status=_program_status(spec, data),
        exit_code=exit_code,
        stdout="" if compile_failed else stdout,
        stderr=stderr,
        execution_time=_parse_time(data.get("time")),
        passed=False,
        tests_total=0,
        tests_passed=0,
        compile_output=stderr if compile_failed else "",
        compile_failed=compile_failed,
        memory_kb=_parse_memory(data.get("memory")),
    )


def _is_python_test_code_harness(spec: LanguageSpec, tests: List[Dict[str, Any]]) -> bool:
    if spec.id != "python" or not tests:
        return False
    return all(isinstance(tc, dict) and "test_code" in tc for tc in tests)


# ---------------------------------------------------------------------------
# Program execution
# ---------------------------------------------------------------------------


async def run_program_remote(
    spec: LanguageSpec,
    code: str,
    tests: Optional[List[Dict[str, Any]]] = None,
    stdin: str = "",
) -> ExecutionOutcome:
    """Run ``code`` on OnlineCompiler.io, optionally against IO test cases."""
    tests = tests or []

    if not tests:
        try:
            data = await _run_sync(spec.onlinecompiler_id, code, stdin, time_limit=_time_limit(spec))
        except OnlineCompilerError as exc:
            return _infrastructure_error(str(exc), 0)
        return _outcome_from_single(spec, data)

    if _is_python_test_code_harness(spec, tests):
        return await _run_python_test_harness(spec, code, tests)

    return await _run_io_tests(spec, code, tests)


async def _run_io_tests(
    spec: LanguageSpec, code: str, tests: List[Dict[str, Any]]
) -> ExecutionOutcome:
    """Run one provider request per IO test case and compare stdout."""
    settings = get_settings()
    semaphore = asyncio.Semaphore(_MAX_CONCURRENCY)

    async def _one(index: int, case: Dict[str, Any]):
        async with semaphore:
            try:
                data = await _run_sync(
                    spec.onlinecompiler_id,
                    code,
                    case.get("stdin") or "",
                    time_limit=_time_limit(spec),
                )
            except OnlineCompilerError as exc:
                return index, case, None, exc
            return index, case, data, None

    gathered = await asyncio.gather(*(_one(i, c) for i, c in enumerate(tests)))

    first_error = next((exc for _, _, _, exc in gathered if exc is not None), None)
    if first_error is not None:
        return _infrastructure_error(str(first_error), len(tests))

    results: List[ProgramTestResult] = []
    passed_count = 0
    any_timeout = False
    compile_failed = False
    compile_output = ""
    total_time = 0.0
    first_stdout = ""
    first_stderr = ""

    for position, (index, case, data, _) in enumerate(sorted(gathered, key=lambda row: row[0])):
        assert data is not None
        stdout = data.get("output") or ""
        stderr = data.get("error") or ""
        exit_code = int(data.get("exit_code") or 0)
        expected = case.get("expected_stdout") or ""
        elapsed = _parse_time(data.get("time"))
        total_time += elapsed

        if index == 0:
            first_stdout, first_stderr = stdout, stderr
        if exit_code == 124:
            any_timeout = True
        if _compile_failure(spec, exit_code, stdout, stderr):
            compile_failed = True
            compile_output = compile_output or stderr

        ok = exit_code == 0 and _normalise_output(stdout) == _normalise_output(expected)
        if ok:
            passed_count += 1
        results.append(
            ProgramTestResult(
                name=case.get("name") or f"test {index + 1}",
                passed=ok,
                status="passed" if ok else ("error" if exit_code != 0 else "failed"),
                exit_code=exit_code,
                stdin=case.get("stdin") or "",
                expected_stdout=expected,
                actual_stdout=stdout,
                stderr="" if ok else stderr,
            )
        )

    all_passed = passed_count == len(tests) and len(tests) > 0
    if any_timeout:
        status = "timeout"
    else:
        status = "completed"

    return ExecutionOutcome(
        status=status,
        exit_code=0 if all_passed else 1,
        stdout=_truncate(first_stdout, settings.SANDBOX_MAX_OUTPUT_BYTES),
        stderr=_truncate(compile_output or first_stderr, settings.SANDBOX_MAX_OUTPUT_BYTES),
        execution_time=round(total_time, 3),
        passed=all_passed,
        tests_total=len(tests),
        tests_passed=passed_count,
        compile_output=compile_output,
        test_results=results,
        compile_failed=compile_failed,
    )


async def _run_python_test_harness(
    spec: LanguageSpec, code: str, tests: List[Dict[str, Any]]
) -> ExecutionOutcome:
    """Execute the assert-based Python harness once and parse its summary."""
    from app.services.sandbox_runner import _build_test_harness

    harness = _build_test_harness(code, tests)
    try:
        data = await _run_sync(spec.onlinecompiler_id, harness, "", time_limit=_time_limit(spec))
    except OnlineCompilerError as exc:
        return _infrastructure_error(str(exc), len(tests))

    stdout = data.get("output") or ""
    stderr = data.get("error") or ""
    exit_code = int(data.get("exit_code") or 0)

    outcomes: Dict[str, str] = {}
    details: Dict[str, str] = {}
    for line in stdout.splitlines():
        if line.startswith("[PASS] "):
            outcomes[line[len("[PASS] "):].strip()] = "passed"
    for line in stderr.splitlines():
        if line.startswith("[FAIL] "):
            rest = line[len("[FAIL] "):]
            name = rest.split(":", 1)[0].strip()
            outcomes[name] = "failed"
            details[name] = rest
        elif line.startswith("[ERROR] "):
            rest = line[len("[ERROR] "):]
            name = rest.split(":", 1)[0].strip()
            outcomes[name] = "error"
            details[name] = rest

    passed_count = 0
    results: List[ProgramTestResult] = []
    for index, case in enumerate(tests):
        name = case.get("name") or f"test {index + 1}"
        outcome = outcomes.get(name, "failed")
        ok = outcome == "passed"
        if ok:
            passed_count += 1
        results.append(
            ProgramTestResult(
                name=name,
                passed=ok,
                status=outcome,
                exit_code=0 if ok else 1,
                stderr=details.get(name, ""),
            )
        )

    total = len(tests)
    passed = exit_code == 0 and passed_count == total and total > 0
    if exit_code == 124:
        status = "timeout"
    elif exit_code in (0, 1, 2):
        status = "completed"
    else:
        status = "error"

    return ExecutionOutcome(
        status=status,
        exit_code=exit_code,
        stdout=_truncate(stdout, get_settings().SANDBOX_MAX_OUTPUT_BYTES),
        stderr=_truncate(stderr, get_settings().SANDBOX_MAX_OUTPUT_BYTES),
        execution_time=_parse_time(data.get("time")),
        passed=passed,
        tests_total=total,
        tests_passed=passed_count,
        test_results=results,
    )


# ---------------------------------------------------------------------------
# SQL execution
# ---------------------------------------------------------------------------


def _build_sqlite_script(schema_sql: str, query: str) -> str:
    """Build a SQLite shell script that prints the query result as JSON.

    ``.mode json`` emits one JSON array of row objects (column names included),
    which is parsed back into ``columns`` / ``rows``. The database is fresh and
    in-memory, matching the isolation the Docker adapter provided.
    """
    query_body = (query or "").strip().rstrip(";").strip()
    lines = [".mode json"]
    if (schema_sql or "").strip():
        lines.append(schema_sql.strip())
    lines.append(f"{query_body};")
    return "\n".join(lines)


def _parse_sqlite_json(stdout: str) -> tuple[List[str], List[List[str]]]:
    text = (stdout or "").strip()
    if not text:
        return [], []
    start = text.find("[")
    end = text.rfind("]")
    if start == -1 or end == -1 or end < start:
        raise ValueError("unexpected SQLite output")
    payload = json.loads(text[start : end + 1])
    if not isinstance(payload, list):
        raise ValueError("unexpected SQLite output")
    columns: List[str] = []
    if payload and isinstance(payload[0], dict):
        columns = [str(key) for key in payload[0].keys()]
    rows: List[List[str]] = []
    for obj in payload:
        if not isinstance(obj, dict):
            continue
        rows.append([("" if obj.get(col) is None else str(obj.get(col))) for col in columns])
    return columns, rows


async def run_sql_remote(
    spec: LanguageSpec,
    schema_sql: str,
    query: str,
    expected_rows: Optional[List[List[str]]] = None,
) -> SqlOutcome:
    """Execute a read-only query on OnlineCompiler.io's SQLite runtime."""
    from app.services.languages.runner import SQL_MAX_ROWS

    script = _build_sqlite_script(schema_sql, query)
    try:
        data = await _run_sync(spec.onlinecompiler_id, script, "", time_limit=_time_limit(spec))
    except OnlineCompilerError as exc:
        return SqlOutcome(status="infrastructure_error", error=str(exc))

    exit_code = int(data.get("exit_code") or 0)
    elapsed = _parse_time(data.get("time"))

    if exit_code == 124:
        return SqlOutcome(status="timeout", error="Query timed out.", execution_time=elapsed)

    stdout = data.get("output") or ""
    stderr = data.get("error") or ""
    if exit_code != 0 and not stdout.strip():
        return SqlOutcome(
            status="error",
            error=(stderr.strip() or "Query execution failed."),
            execution_time=elapsed,
        )

    try:
        columns, rows = _parse_sqlite_json(stdout)
    except Exception as exc:  # noqa: BLE001 - malformed provider output
        return SqlOutcome(
            status="error",
            error=f"Could not read query result: {exc}",
            execution_time=elapsed,
        )

    truncated = len(rows) > SQL_MAX_ROWS
    rows = rows[:SQL_MAX_ROWS]

    passed: Optional[bool] = None
    tests_total = 0
    tests_passed = 0
    if expected_rows is not None:
        tests_total = 1
        normalised_expected = [[str(cell) for cell in row] for row in expected_rows]
        normalised_actual = [[str(cell) for cell in row] for row in rows]
        passed = normalised_expected == normalised_actual
        tests_passed = 1 if passed else 0

    return SqlOutcome(
        status="completed",
        columns=columns,
        rows=rows,
        row_count=len(rows),
        execution_time=elapsed,
        passed=passed,
        tests_total=tests_total,
        tests_passed=tests_passed,
        truncated=truncated,
    )
