import asyncio
from datetime import datetime, timezone
from typing import Any, Dict

import docker
from fastapi import APIRouter

from app.core.config import get_settings
from app.core.database import ping_mongo
from app.services.llm_service import llm

router = APIRouter(tags=["health"])


def _check_docker() -> bool:
    try:
        client = docker.from_env()
        client.ping()
        return True
    except Exception:
        return False


async def _sandbox_health() -> Dict[str, Any]:
    """Describe the active code-execution backend without exposing secrets."""
    settings = get_settings()
    if settings.execution_backend == "onlinecompiler":
        configured = settings.onlinecompiler_configured
        return {
            "backend": "onlinecompiler",
            "available": configured,
            "engine": "OnlineCompiler.io",
            "detail": (
                "Hosted code execution via OnlineCompiler.io."
                if configured
                else "ONLINECOMPILER_API_KEY is not configured on the API host."
            ),
        }
    docker_ok = await asyncio.to_thread(_check_docker)
    return {
        "backend": "docker",
        "available": docker_ok,
        "engine": settings.SANDBOX_DOCKER_IMAGE,
        "detail": f"Ephemeral runner image: {settings.SANDBOX_DOCKER_IMAGE}",
    }


@router.get("/health")
async def health_check():
    settings = get_settings()
    mongo_ok = await ping_mongo()
    sandbox = await _sandbox_health()
    llm_status = llm.provider_status()

    return {
        "status": "ok" if mongo_ok else "degraded",
        "mongodb": "connected" if mongo_ok else "disconnected",
        # Kept for backward compatibility: whether code execution is usable now.
        "docker_sandbox": "available" if sandbox["available"] else "unavailable",
        "execution_backend": sandbox["backend"],
        "sandbox_engine": sandbox["engine"],
        "sandbox_detail": sandbox["detail"],
        "llm_provider": llm_status,
        "sandbox_image": settings.SANDBOX_DOCKER_IMAGE,
        "demo_cache_enabled": settings.LLM_DEMO_CACHE_ENABLED,
        "checked_at": datetime.now(timezone.utc).isoformat(),
    }
