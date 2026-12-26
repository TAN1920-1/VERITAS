"""Provider registry: builds the active provider from settings and tracks its
availability so a failing provider is not retried on every request.

Only ONE provider is ever active (never run every provider simultaneously).
"""

from __future__ import annotations

import asyncio
import time
from typing import Dict, Optional

from app.core.config import get_settings
from app.services.providers.base import BaseProvider, ProviderError

OLLAMA_DEFAULT_BASE_URL = "http://host.docker.internal:11434/v1"
OLLAMA_DEFAULT_MODEL = "qwen3:1.7b"
OPENAI_DEFAULT_BASE_URL = "https://api.openai.com/v1"
OPENAI_DEFAULT_MODEL = "gpt-4o-mini"
GEMINI_DEFAULT_MODEL = "gemini-2.0-flash"


class ProviderRegistry:
    def __init__(self) -> None:
        self._failure_until: Dict[str, float] = {}
        self._last_error: Dict[str, str] = {}
        self._rate_limited: Dict[str, bool] = {}
        self._semaphore: Optional[asyncio.Semaphore] = None
        self._semaphore_loop = None
        self._semaphore_limit = 0

    # -- construction -----------------------------------------------------------
    def build(self) -> Optional[BaseProvider]:
        settings = get_settings()
        provider = (settings.LLM_PROVIDER or "openai").lower()
        from app.services.providers.gemini import GeminiProvider
        from app.services.providers.openai_compatible import OpenAICompatibleProvider

        if provider == "gemini":
            return GeminiProvider(
                api_key=settings.LLM_API_KEY,
                model=settings.LLM_MODEL or GEMINI_DEFAULT_MODEL,
            )
        if provider == "ollama":
            # From inside Docker, the host is host.docker.internal — never localhost.
            return OpenAICompatibleProvider(
                name="ollama",
                base_url=settings.LLM_BASE_URL or OLLAMA_DEFAULT_BASE_URL,
                api_key=settings.LLM_API_KEY,
                model=settings.LLM_MODEL or OLLAMA_DEFAULT_MODEL,
                requires_key=False,
                supports_response_format=False,
                # Local reasoning models are far too slow with thinking enabled.
                disable_thinking=True,
            )
        return OpenAICompatibleProvider(
            name="openai",
            base_url=settings.LLM_BASE_URL or OPENAI_DEFAULT_BASE_URL,
            api_key=settings.LLM_API_KEY,
            model=settings.LLM_MODEL or OPENAI_DEFAULT_MODEL,
            requires_key=True,
            supports_response_format=True,
        )

    def active_provider(self) -> Optional[BaseProvider]:
        return self.build()

    # -- availability tracking --------------------------------------------------
    def is_available(self, name: str) -> bool:
        return time.monotonic() >= self._failure_until.get(name, 0.0)

    def mark_failure(self, name: str, exc: Optional[Exception] = None) -> None:
        settings = get_settings()
        cooldown = max(0, int(settings.LLM_HEALTH_COOLDOWN_SECONDS))
        self._failure_until[name] = time.monotonic() + cooldown
        if isinstance(exc, ProviderError):
            self._last_error[name] = exc.kind
            if exc.kind == "rate_limit":
                self._rate_limited[name] = True
        else:
            self._last_error[name] = "error"

    def mark_success(self, name: str) -> None:
        self._failure_until.pop(name, None)
        self._last_error.pop(name, None)
        self._rate_limited.pop(name, None)

    async def check_health(self, provider: BaseProvider) -> bool:
        healthy = await provider.health_check()
        if healthy:
            self.mark_success(provider.name)
        else:
            self.mark_failure(provider.name)
        return healthy

    # -- concurrency ------------------------------------------------------------
    def concurrency_guard(self) -> asyncio.Semaphore:
        """Return a semaphore bounding simultaneous inference requests.

        Recreated when the event loop or the configured limit changes, which keeps
        tests (each with its own loop) and hot-reloaded settings correct.
        """
        loop = asyncio.get_running_loop()
        limit = max(1, int(get_settings().LLM_MAX_CONCURRENCY))
        if self._semaphore is None or self._semaphore_loop is not loop or self._semaphore_limit != limit:
            self._semaphore = asyncio.Semaphore(limit)
            self._semaphore_loop = loop
            self._semaphore_limit = limit
        return self._semaphore

    # -- introspection ----------------------------------------------------------
    def status(self) -> Dict[str, object]:
        provider = self.active_provider()
        name = provider.name if provider else "none"
        configured = bool(provider and provider.is_configured())
        return {
            "provider": name,
            "model": getattr(provider, "model", None),
            "configured": configured,
            "available": configured and self.is_available(name),
            "rate_limited": bool(self._rate_limited.get(name)),
            "last_error": self._last_error.get(name),
        }


registry = ProviderRegistry()
