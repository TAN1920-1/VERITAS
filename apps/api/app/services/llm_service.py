import json
import re
from pathlib import Path
from typing import Any, Dict, Optional, Tuple, Type, TypeVar

from pydantic import BaseModel, ValidationError

from app.core.config import get_settings
from app.core.errors import VeritasError
from app.services.providers.base import ProviderError
from app.services.providers.registry import registry

T = TypeVar("T", bound=BaseModel)

_KIND_TO_STATUS = {
    "timeout": 504,
    "rate_limit": 429,
    "auth": 502,
    "server_error": 502,
    "network": 502,
    "bad_request": 502,
    "bad_response": 502,
    "error": 502,
    "not_configured": 503,
    "unavailable": 503,
}


class LLMServiceError(VeritasError):
    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message=message, status_code=status_code, code="LLM_ERROR")


def _extract_json_object(raw_text: str) -> Dict[str, Any]:
    text = raw_text.strip()
    # Strip markdown code fences if present
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", text)
    if fence_match:
        text = fence_match.group(1).strip()

    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    # Fallback: locate outermost { ... }
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        try:
            parsed = json.loads(text[start : end + 1])
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError as exc:
            raise LLMServiceError(f"LLM returned invalid JSON: {exc}") from exc

    raise LLMServiceError("LLM response did not contain a valid JSON object.")


class LLMService:
    """Thin orchestration layer over the active provider.

    Two entry points:

    * :meth:`generate_json` — the historical, strict call used by analysis /
      evidence / practical generation. It raises on failure (matching the existing
      contract and tests) and can fall back to an offline demo cache.
    * :meth:`enhance_json` — an optional, *non-raising* call used by the
      fallback-first viva engine. It returns ``None`` on any problem so the
      caller simply keeps its deterministic result.
    """

    # -- helpers ----------------------------------------------------------------
    def _load_demo_cache(self, demo_sample_key: str, task_key: str) -> Optional[Dict[str, Any]]:
        settings = get_settings()
        if not settings.LLM_DEMO_CACHE_ENABLED or not demo_sample_key:
            return None
        cache_path = Path(settings.EVAL_DIR) / "evaluation" / f"{demo_sample_key}_cache.json"
        if not cache_path.exists():
            return None
        try:
            with cache_path.open("r", encoding="utf-8") as f:
                data = json.load(f)
            return data.get(task_key)
        except Exception:
            return None

    @staticmethod
    def _materialize(
        data: Dict[str, Any],
        response_schema: Optional[Type[T]],
        source: str,
    ) -> Tuple[Dict[str, Any], str]:
        if response_schema is not None:
            validated = response_schema.model_validate(data)
            return validated.model_dump(), source
        return data, source

    def provider_status(self) -> Dict[str, Any]:
        return registry.status()

    def is_available(self) -> bool:
        return bool(registry.status().get("available"))

    # -- provider invocation ----------------------------------------------------
    async def _call_provider(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        timeout: float,
        retries: int,
        track_availability: bool = True,
    ) -> str:
        provider = registry.active_provider()
        if provider is None or not provider.is_configured():
            raise LLMServiceError(
                "No LLM provider is configured for the current LLM_PROVIDER setting.",
                status_code=503,
            )
        if not registry.is_available(provider.name):
            raise LLMServiceError(
                f"Provider '{provider.name}' is temporarily unavailable after a recent failure.",
                status_code=503,
            )

        settings = get_settings()
        guard = registry.concurrency_guard()
        async with guard:
            try:
                raw = await provider.complete_json(
                    system_prompt,
                    user_prompt,
                    timeout=timeout,
                    retries=retries,
                    backoff=settings.LLM_RETRY_BACKOFF_SECONDS,
                )
            except ProviderError as exc:
                # Optional enhancement calls must never disable the provider for
                # mandatory calls: their timeout is a deliberately short ceiling,
                # not evidence that the provider is down.
                if track_availability:
                    registry.mark_failure(provider.name, exc)
                raise LLMServiceError(
                    exc.message, status_code=_KIND_TO_STATUS.get(exc.kind, 502)
                ) from exc
            registry.mark_success(provider.name)
            return raw

    # -- public API -------------------------------------------------------------
    async def generate_json(
        self,
        system_prompt: str,
        user_prompt: str,
        response_schema: Optional[Type[T]] = None,
        demo_sample_key: Optional[str] = None,
        cache_task_key: Optional[str] = None,
    ) -> Tuple[Dict[str, Any], str]:
        """Execute a structured JSON LLM call.

        Returns ``(validated_dict, source)`` where source is ``"live"`` or
        ``"demo_cache"``. Raises :class:`LLMServiceError` when nothing is available.
        """
        settings = get_settings()
        provider = registry.active_provider()
        configured = bool(provider and provider.is_configured())

        # Offline demo cache first when no provider is configured.
        if demo_sample_key and cache_task_key and not configured:
            cached = self._load_demo_cache(demo_sample_key, cache_task_key)
            if cached is not None:
                return self._materialize(cached, response_schema, "demo_cache")

        if not configured:
            raise LLMServiceError(
                "No LLM provider is configured. Set LLM_API_KEY (or point LLM_PROVIDER at a "
                "reachable Ollama) in .env, or use a seeded demo submission.",
                status_code=503,
            )

        try:
            raw = await self._call_provider(
                system_prompt,
                user_prompt,
                timeout=settings.LLM_TIMEOUT_SECONDS,
                retries=settings.LLM_MAX_RETRIES,
            )
            parsed = _extract_json_object(raw)
            return self._materialize(parsed, response_schema, "live")
        except (LLMServiceError, ValidationError) as exc:
            # Fall back to the demo cache for seeded submissions when the live call fails.
            if demo_sample_key and cache_task_key:
                cached = self._load_demo_cache(demo_sample_key, cache_task_key)
                if cached is not None:
                    return self._materialize(cached, response_schema, "demo_cache")
            if isinstance(exc, ValidationError):
                raise LLMServiceError(f"LLM output failed schema validation: {exc}") from exc
            raise

    async def enhance_json(
        self,
        system_prompt: str,
        user_prompt: str,
        response_schema: Optional[Type[T]] = None,
        *,
        timeout: Optional[float] = None,
        demo_sample_key: Optional[str] = None,
        cache_task_key: Optional[str] = None,
    ) -> Optional[Tuple[Dict[str, Any], str]]:
        """Optional enhancement call that never raises and never blocks.

        Returns ``(dict, source)`` or ``None``. Used by the fallback-first engine:
        any failure simply means the caller keeps its rule-based result.
        """
        settings = get_settings()
        provider = registry.active_provider()
        configured = bool(provider and provider.is_configured())

        # A live enhancement is only attempted when it is enabled *and* a provider
        # is actually usable. Everything else falls through to the offline demo
        # cache below.
        live_enabled = (
            settings.LLM_ENHANCEMENT_ENABLED
            and configured
            and registry.is_available(provider.name)
        )

        if live_enabled:
            eff_timeout = float(timeout or settings.LLM_ENHANCEMENT_TIMEOUT_SECONDS)
            try:
                raw = await self._call_provider(
                    system_prompt,
                    user_prompt,
                    timeout=eff_timeout,
                    retries=0,
                    track_availability=False,
                )
                parsed = _extract_json_object(raw)
                return self._materialize(parsed, response_schema, "live")
            except (LLMServiceError, ValidationError):
                pass  # fall through to the offline demo cache

        # Offline demo cache: keeps the curated A/B/C demo deterministic and
        # reproducible when no live enhancement happens (enhancement disabled,
        # provider unavailable, or the live call failed).
        if demo_sample_key and cache_task_key:
            cached = self._load_demo_cache(demo_sample_key, cache_task_key)
            if cached is not None:
                try:
                    return self._materialize(cached, response_schema, "demo_cache")
                except ValidationError:
                    return None

        return None


llm = LLMService()
