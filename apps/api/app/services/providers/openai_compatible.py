"""OpenAI-compatible chat-completions provider.

This one implementation serves both OpenAI and Ollama, because Ollama exposes an
OpenAI-compatible endpoint at ``{host}/v1``. Differences (auth header, JSON-mode
support) are expressed via constructor flags rather than a separate class.
"""

from __future__ import annotations

import asyncio

import httpx

from app.services.providers.base import RETRYABLE_KINDS, BaseProvider, ProviderError

_PLACEHOLDER_KEYS = {"", "your_api_key_here", "changeme"}


class OpenAICompatibleProvider(BaseProvider):
    def __init__(
        self,
        *,
        name: str,
        base_url: str,
        api_key: str,
        model: str,
        requires_key: bool = True,
        supports_response_format: bool = True,
        disable_thinking: bool = False,
    ) -> None:
        self.name = name
        self.base_url = (base_url or "").rstrip("/")
        self.api_key = api_key or ""
        self.model = model
        self.requires_key = requires_key
        self.supports_response_format = supports_response_format
        # Reasoning models (e.g. qwen3) emit a long hidden chain-of-thought before
        # answering. On slow local hardware that dominates latency, so we ask for a
        # direct answer instead. Ignored by providers/models that do not reason.
        self.disable_thinking = disable_thinking

    def is_configured(self) -> bool:
        if self.requires_key and (self.api_key or "").strip() in _PLACEHOLDER_KEYS:
            return False
        return bool(self.base_url)

    def _headers(self) -> dict:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        return headers

    @staticmethod
    def _classify(name: str, resp: httpx.Response) -> ProviderError:
        code = resp.status_code
        if code == 429:
            return ProviderError(f"{name} rate limit exceeded (429).", kind="rate_limit", status_code=429)
        if code in (401, 403):
            return ProviderError(f"{name} rejected the credentials ({code}).", kind="auth", status_code=code)
        if code >= 500:
            return ProviderError(f"{name} server error ({code}).", kind="server_error", status_code=code)
        return ProviderError(f"{name} returned HTTP {code}: {resp.text[:200]}", kind="bad_request", status_code=code)

    async def _once(self, system_prompt: str, user_prompt: str, timeout: float) -> str:
        url = f"{self.base_url}/chat/completions"
        payload = {
            "model": self.model,
            "temperature": 0.2,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        if self.supports_response_format:
            payload["response_format"] = {"type": "json_object"}
        if self.disable_thinking:
            payload["reasoning_effort"] = "none"
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.post(url, headers=self._headers(), json=payload)
        except httpx.TimeoutException as exc:
            raise ProviderError(f"{self.name} request timed out.", kind="timeout") from exc
        except httpx.RequestError as exc:
            raise ProviderError(f"{self.name} network error: {exc}", kind="network") from exc

        if resp.status_code >= 400:
            raise self._classify(self.name, resp)
        try:
            return resp.json()["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ProviderError(
                f"{self.name} returned an unexpected response structure.", kind="bad_response"
            ) from exc

    async def complete_json(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        timeout: float,
        retries: int = 0,
        backoff: float = 0.5,
    ) -> str:
        attempt = 0
        while True:
            try:
                return await self._once(system_prompt, user_prompt, timeout)
            except ProviderError as exc:
                if exc.kind in RETRYABLE_KINDS and attempt < retries:
                    attempt += 1
                    await asyncio.sleep(backoff * attempt)
                    continue
                raise

    async def health_check(self, *, timeout: float = 3.0) -> bool:
        if not self.is_configured():
            return False
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.get(f"{self.base_url}/models", headers=self._headers())
            return resp.status_code < 500
        except Exception:
            return False
