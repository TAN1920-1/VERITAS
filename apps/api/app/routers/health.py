import asyncio
import docker
from fastapi import APIRouter
from app.core.database import ping_mongo

router = APIRouter(tags=["health"])


def _check_docker() -> bool:
    try:
        client = docker.from_env()
        client.ping()
        return True
    except Exception:
        return False


@router.get("/health")
async def health_check():
    mongo_ok = await ping_mongo()
    docker_ok = await asyncio.to_thread(_check_docker)
    return {
        "status": "ok" if mongo_ok else "degraded",
        "mongodb": "connected" if mongo_ok else "disconnected",
        "docker_sandbox": "available" if docker_ok else "unavailable",
    }
