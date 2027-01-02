"""Tests for the OnlineCompiler.io production execution backend.

The provider is never called for real: ``_run_sync`` (the single HTTP boundary)
is stubbed, so these tests assert the *mapping* — request selection, response
parsing, exit-code handling and error surfacing — without fabricating execution.
"""

import asyncio
import json

import pytest

from app.core.config import Settings
from app.services.languages import onlinecompiler
from app.services.languages.onlinecompiler import (
    OnlineCompilerError,
    _build_sqlite_script,
    run_program_remote,
    run_sql_remote,
)
from app.services.languages.registry import LANGUAGES, image_available
from app.services.languages.runner import ExecutionOutcome


def _settings(**overrides) -> Settings:
    values = {
        "CODE_EXECUTION_BACKEND": "onlinecompiler",
        "ONLINECOMPILER_API_KEY": "test-key",
        "ONLINECOMPILER_BASE_URL": "https://api.onlinecompiler.io",
        "ONLINECOMPILER_TIMEOUT_SECONDS": 40.0,
        "SANDBOX_MAX_OUTPUT_BYTES": 16384,
        "SANDBOX_TIMEOUT_SECONDS": 5,
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)


@pytest.fixture
def oc(monkeypatch):
    """Point the onlinecompiler module at a controlled Settings instance."""

    def _apply(**overrides) -> Settings:
        settings = _settings(**overrides)
        monkeypatch.setattr(onlinecompiler, "get_settings", lambda: settings)
        return settings

    return _apply


def _stub_run_sync(monkeypatch, response=None, error=None):
    calls = []

    async def fake(compiler, code, stdin="", *, time_limit=None):
        calls.append({"compiler": compiler, "code": code, "stdin": stdin, "time_limit": time_limit})
        if error is not None:
            raise error
        return response

    monkeypatch.setattr(onlinecompiler, "_run_sync", fake)
    return calls


# ---------------------------------------------------------------------------
# Compiler id mapping
# ---------------------------------------------------------------------------


def test_registry_maps_languages_to_provider_compiler_ids():
    expected = {
        "python": "python-3.14",
        "c": "gcc-15",
        "cpp": "g++-15",
        "java": "openjdk-25",
        "javascript": "nodejs-24",
        "typescript": "typescript-deno",
        "csharp": "dotnet-csharp-10",
        "go": "go-1.26",
        "php": "php-8.5",
        "kotlin": "kotlin-2.4",
        "sql": "sqlite-3",
    }
    for language_id, compiler_id in expected.items():
        assert LANGUAGES[language_id].onlinecompiler_id == compiler_id


# ---------------------------------------------------------------------------
# Availability
# ---------------------------------------------------------------------------


def test_availability_uses_onlinecompiler_when_key_present(monkeypatch):
    monkeypatch.setattr("app.core.config.get_settings", lambda: _settings())
    assert image_available(LANGUAGES["python"]) is True
    assert image_available(LANGUAGES["sql"]) is True


def test_availability_false_when_key_missing(monkeypatch):
    monkeypatch.setattr(
        "app.core.config.get_settings",
        lambda: _settings(ONLINECOMPILER_API_KEY=""),
    )
    assert image_available(LANGUAGES["python"]) is False


def test_backend_inferred_from_presence_of_key():
    assert _settings(CODE_EXECUTION_BACKEND="", ONLINECOMPILER_API_KEY="k").execution_backend == "onlinecompiler"
    assert _settings(CODE_EXECUTION_BACKEND="", ONLINECOMPILER_API_KEY="").execution_backend == "docker"
    assert _settings(CODE_EXECUTION_BACKEND="docker", ONLINECOMPILER_API_KEY="k").execution_backend == "docker"


# ---------------------------------------------------------------------------
# Program execution mapping
# ---------------------------------------------------------------------------


def test_run_success_maps_output_and_time(oc, monkeypatch):
    oc()
    _stub_run_sync(
        monkeypatch,
        response={
            "output": "Hello VERITAS\n",
            "error": "",
            "status": "success",
            "exit_code": 0,
            "time": "0.0248",
            "memory": "8192",
        },
    )
    outcome = asyncio.run(run_program_remote(LANGUAGES["python"], "print('Hello VERITAS')"))
    assert outcome.status == "completed"
    assert outcome.exit_code == 0
    assert outcome.stdout == "Hello VERITAS\n"
    # _parse_time rounds to millisecond precision (0.0248 -> 0.025).
    assert outcome.execution_time == pytest.approx(0.025)
    assert outcome.memory_kb == 8192
    assert outcome.compile_failed is False


def test_stdin_is_forwarded(oc, monkeypatch):
    oc()
    calls = _stub_run_sync(
        monkeypatch,
        response={"output": "World\n", "error": "", "status": "success", "exit_code": 0, "time": "0.01"},
    )
    asyncio.run(run_program_remote(LANGUAGES["python"], "print(input())", stdin="World"))
    assert calls[0]["stdin"] == "World"
    assert calls[0]["compiler"] == "python-3.14"
    assert calls[0]["time_limit"] == 5


def test_timeout_status(oc, monkeypatch):
    oc()
    _stub_run_sync(
        monkeypatch,
        response={"output": "", "error": "timed out", "status": "error", "exit_code": 124, "time": "5.0"},
    )
    outcome = asyncio.run(run_program_remote(LANGUAGES["python"], "while True: pass"))
    assert outcome.status == "timeout"
    assert outcome.exit_code == 124


def test_compile_error_detected_for_compiled_language(oc, monkeypatch):
    oc()
    _stub_run_sync(
        monkeypatch,
        response={
            "output": "",
            "error": "main.cpp:1:1: error: expected unqualified-id",
            "status": "error",
            "exit_code": 1,
        },
    )
    outcome = asyncio.run(run_program_remote(LANGUAGES["cpp"], "int main( {"))
    assert outcome.compile_failed is True
    assert "error:" in outcome.compile_output
    assert outcome.stdout == ""


def test_runtime_error_not_treated_as_compile_error(oc, monkeypatch):
    oc()
    _stub_run_sync(
        monkeypatch,
        response={
            "output": "before crash\n",
            "error": "IndexError: list index out of range",
            "status": "error",
            "exit_code": 1,
        },
    )
    outcome = asyncio.run(run_program_remote(LANGUAGES["python"], "raise IndexError"))
    assert outcome.status == "error"
    assert outcome.compile_failed is False
    assert outcome.stdout == "before crash\n"


def test_io_tests_compare_expected_output(oc, monkeypatch):
    oc()
    tests = [
        {"name": "case 1", "stdin": "2\n", "expected_stdout": "4\n"},
        {"name": "case 2", "stdin": "3\n", "expected_stdout": "6\n"},
    ]
    responses = [
        {"output": "4\n", "error": "", "status": "success", "exit_code": 0, "time": "0.1"},
        {"output": "9\n", "error": "", "status": "success", "exit_code": 0, "time": "0.1"},
    ]
    counter = {"i": 0}

    async def fake(compiler, code, stdin="", *, time_limit=None):
        response = responses[counter["i"]]
        counter["i"] += 1
        return response

    monkeypatch.setattr(onlinecompiler, "_run_sync", fake)
    outcome = asyncio.run(run_program_remote(LANGUAGES["cpp"], "// code", tests=tests))
    assert outcome.tests_total == 2
    assert outcome.tests_passed == 1
    assert outcome.passed is False
    assert outcome.test_results[0].passed is True
    assert outcome.test_results[1].passed is False


def test_python_test_code_harness(oc, monkeypatch):
    oc()
    _stub_run_sync(
        monkeypatch,
        response={
            "output": "[PASS] t1\n__VERITAS_SUMMARY__:1/1\n",
            "error": "",
            "status": "success",
            "exit_code": 0,
            "time": "0.05",
        },
    )
    tests = [{"name": "t1", "test_code": "assert add(1, 1) == 2"}]
    outcome = asyncio.run(run_program_remote(LANGUAGES["python"], "def add(a,b): return a+b", tests=tests))
    assert outcome.tests_total == 1
    assert outcome.tests_passed == 1
    assert outcome.passed is True


# ---------------------------------------------------------------------------
# Error handling / provider failures
# ---------------------------------------------------------------------------


def test_provider_error_is_infrastructure_error_and_not_docker(oc, monkeypatch):
    oc()
    _stub_run_sync(monkeypatch, error=OnlineCompilerError("boom", kind="unavailable"))
    outcome = asyncio.run(run_program_remote(LANGUAGES["python"], "print(1)"))
    assert outcome.status == "infrastructure_error"
    assert "Docker" not in outcome.stderr


def test_missing_key_returns_clear_error(monkeypatch):
    monkeypatch.setattr(onlinecompiler, "get_settings", lambda: _settings(ONLINECOMPILER_API_KEY=""))
    outcome = asyncio.run(run_program_remote(LANGUAGES["python"], "print(1)"))
    assert outcome.status == "infrastructure_error"
    assert "ONLINECOMPILER_API_KEY" in outcome.stderr


class _FakeResponse:
    def __init__(self, status_code, payload=None, text=""):
        self.status_code = status_code
        self._payload = payload
        self.text = text

    def json(self):
        if self._payload is None:
            raise ValueError("no json")
        return self._payload


class _FakeAsyncClient:
    def __init__(self, response):
        self._response = response

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def post(self, *args, **kwargs):
        return self._response


def _patch_http(monkeypatch, response):
    monkeypatch.setattr(onlinecompiler.httpx, "AsyncClient", lambda **kwargs: _FakeAsyncClient(response))


@pytest.mark.parametrize(
    "status_code,expected_kind",
    [(401, "auth"), (403, "auth"), (429, "unavailable"), (500, "unavailable"), (400, "bad_request")],
)
def test_run_sync_maps_http_status(oc, monkeypatch, status_code, expected_kind):
    oc()
    _patch_http(monkeypatch, _FakeResponse(status_code, payload={"error": "nope"}))
    with pytest.raises(OnlineCompilerError) as excinfo:
        asyncio.run(onlinecompiler._run_sync("python-3.14", "print(1)"))
    assert excinfo.value.kind == expected_kind


def test_run_sync_invalid_json(oc, monkeypatch):
    oc()
    _patch_http(monkeypatch, _FakeResponse(200, payload=None))
    with pytest.raises(OnlineCompilerError) as excinfo:
        asyncio.run(onlinecompiler._run_sync("python-3.14", "print(1)"))
    assert excinfo.value.kind == "error"


# ---------------------------------------------------------------------------
# SQL execution
# ---------------------------------------------------------------------------


def test_sqlite_script_uses_json_mode():
    script = _build_sqlite_script("CREATE TABLE t(a);", "SELECT a FROM t")
    assert script.splitlines()[0] == ".mode json"
    assert script.strip().endswith("SELECT a FROM t;")


def test_run_sql_maps_rows(oc, monkeypatch):
    oc()
    rows = [{"id": 1, "name": "Ada"}, {"id": 2, "name": None}]
    _stub_run_sync(
        monkeypatch,
        response={
            "output": json.dumps(rows),
            "error": "",
            "status": "success",
            "exit_code": 0,
            "time": "0.02",
        },
    )
    outcome = asyncio.run(
        run_sql_remote(LANGUAGES["sql"], "CREATE TABLE students(id INT, name TEXT);", "SELECT * FROM students")
    )
    assert outcome.status == "completed"
    assert outcome.columns == ["id", "name"]
    assert outcome.rows == [["1", "Ada"], ["2", ""]]
    assert outcome.row_count == 2


def test_run_sql_provider_unavailable(oc, monkeypatch):
    oc()
    _stub_run_sync(monkeypatch, error=OnlineCompilerError("down", kind="unavailable"))
    outcome = asyncio.run(run_sql_remote(LANGUAGES["sql"], "CREATE TABLE t(a);", "SELECT * FROM t"))
    assert outcome.status == "infrastructure_error"


# ---------------------------------------------------------------------------
# Backend dispatch
# ---------------------------------------------------------------------------


def test_language_runner_dispatches_to_onlinecompiler(monkeypatch):
    from app.services.languages import runner as runner_mod

    monkeypatch.setattr(runner_mod, "get_settings", lambda: _settings())
    seen = {}

    async def fake_remote(spec, code, tests=None, stdin=""):
        seen["spec"] = spec.id
        return ExecutionOutcome(status="completed", exit_code=0, stdout="ok", stderr="", execution_time=0.1)

    monkeypatch.setattr(onlinecompiler, "run_program_remote", fake_remote)
    outcome = asyncio.run(runner_mod.language_runner.run_program(LANGUAGES["python"], "print(1)"))
    assert seen["spec"] == "python"
    assert outcome.stdout == "ok"


def test_language_runner_uses_docker_when_selected(monkeypatch):
    from app.services.languages import runner as runner_mod

    monkeypatch.setattr(
        runner_mod, "get_settings", lambda: _settings(CODE_EXECUTION_BACKEND="docker", ONLINECOMPILER_API_KEY="")
    )
    used = {"docker": False}

    def fake_docker(spec, code, tests=None, stdin=""):
        used["docker"] = True
        return ExecutionOutcome(status="completed", exit_code=0, stdout="docker", stderr="", execution_time=0.0)

    async def boom(*args, **kwargs):
        raise AssertionError("OnlineCompiler.io must not be called for the docker backend")

    monkeypatch.setattr(runner_mod, "run_program", fake_docker)
    monkeypatch.setattr(onlinecompiler, "run_program_remote", boom)
    outcome = asyncio.run(runner_mod.language_runner.run_program(LANGUAGES["python"], "print(1)"))
    assert used["docker"] is True
    assert outcome.stdout == "docker"


# ---------------------------------------------------------------------------
# Additional language / edge-case coverage
# ---------------------------------------------------------------------------


def test_java_execution_uses_openjdk_compiler(oc, monkeypatch):
    oc()
    calls = _stub_run_sync(
        monkeypatch,
        response={"output": "42\n", "error": "", "status": "success", "exit_code": 0, "time": "0.35"},
    )
    outcome = asyncio.run(
        run_program_remote(LANGUAGES["java"], "public class Main { public static void main(String[] a){} }", stdin="41")
    )
    assert calls[0]["compiler"] == "openjdk-25"
    assert calls[0]["stdin"] == "41"
    assert outcome.status == "completed"
    assert outcome.stdout == "42\n"


def test_empty_source_code_is_forwarded_and_mapped(oc, monkeypatch):
    oc()
    calls = _stub_run_sync(
        monkeypatch,
        response={
            "output": "",
            "error": "SyntaxError: invalid syntax",
            "status": "error",
            "exit_code": 1,
            "time": "0.02",
        },
    )
    outcome = asyncio.run(run_program_remote(LANGUAGES["python"], ""))
    # Empty source is forwarded verbatim; the provider's error is surfaced, not raised.
    assert calls[0]["code"] == ""
    assert outcome.status == "error"
    assert outcome.compile_failed is False
    assert "SyntaxError" in outcome.stderr


def test_unsupported_language_is_rejected():
    from app.core.errors import VeritasError
    from app.routers.coding import _spec_or_404

    with pytest.raises(VeritasError) as excinfo:
        _spec_or_404("brainfuck")
    assert excinfo.value.code == "UNSUPPORTED_LANGUAGE"
    assert excinfo.value.status_code == 400


def test_run_route_reports_missing_credentials(monkeypatch):
    from app.core.errors import VeritasError
    from app.routers import coding

    settings = _settings(ONLINECOMPILER_API_KEY="")
    monkeypatch.setattr("app.core.config.get_settings", lambda: settings)
    monkeypatch.setattr(coding, "get_settings", lambda: settings)
    with pytest.raises(VeritasError) as excinfo:
        coding._require_runtime(LANGUAGES["python"])
    assert excinfo.value.code == "EXECUTION_BACKEND_NOT_CONFIGURED"
    assert excinfo.value.status_code == 503
    assert "ONLINECOMPILER_API_KEY" in str(excinfo.value)


def test_run_route_rejects_unprovisioned_runtime_on_docker(monkeypatch):
    from app.core.errors import VeritasError
    from app.routers import coding

    settings = _settings(CODE_EXECUTION_BACKEND="docker", ONLINECOMPILER_API_KEY="")
    monkeypatch.setattr("app.core.config.get_settings", lambda: settings)
    monkeypatch.setattr(coding, "get_settings", lambda: settings)
    monkeypatch.setattr(coding, "image_available", lambda spec: False)
    with pytest.raises(VeritasError) as excinfo:
        coding._require_runtime(LANGUAGES["python"])
    assert excinfo.value.code == "RUNTIME_UNAVAILABLE"
    assert excinfo.value.status_code == 503
