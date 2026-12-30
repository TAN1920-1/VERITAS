from functools import lru_cache
from pathlib import Path
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict


def _resolve_root() -> Path:
    """Locate the project root that contains the shared `packages` and `eval`
    directories. Works both in Docker (code mounted at /app) and when running
    the API directly from the repository (apps/api/app/core/config.py)."""
    here = Path(__file__).resolve()
    for candidate in here.parents:
        if (candidate / "packages").is_dir() and (candidate / "eval").is_dir():
            return candidate
    return here.parents[2]


ROOT_DIR = _resolve_root()

# Proctoring: minimum number of browser-reported focus/tab-switch violations
# before a submission is flagged for faculty attention.
PROCTORING_FLAG_THRESHOLD = 3

# Proctoring: marks deducted from the provisional (rubric-derived) mark for each
# recorded focus/tab-switch violation.
PROCTORING_MARK_PENALTY = 5

# Proctoring: number of violations (warnings) before a submission is suspended.
# Once reached, further viva answers / practical runs are blocked pending review.
PROCTORING_SUSPENSION_THRESHOLD = 5


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # MongoDB
    MONGODB_URI: str = "mongodb://localhost:27017"
    MONGODB_DB_NAME: str = "veritas"

    # API
    API_HOST: str = "0.0.0.0"
    API_PORT: int = 8000
    CORS_ORIGINS: str = "http://localhost:3000"

    # Authentication
    SECRET_KEY: str = "dev-insecure-secret-change-me"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440  # 24 hours
    ACTIVATION_TOKEN_EXPIRE_HOURS: int = 72
    PASSWORD_MIN_LENGTH: int = 8

    # Bootstrap accounts / onboarding
    SEED_DEFAULT_ADMIN: bool = True
    ADMIN_EMAIL: str = "admin@university.edu"
    ADMIN_PASSWORD: str = "Admin@12345"
    ADMIN_NAME: str = "University Administrator"
    FACULTY_INVITE_TOKEN: str = "faculty-activation-demo-token"

    # Demo fixture seeding (POST /demo/seed). Disable in real deployments so the
    # curated A/B/C sample data cannot be injected into a production database.
    DEMO_SEED_ENABLED: bool = True

    # LLM (optional enhancement only — VERITAS works fully without any provider)
    LLM_PROVIDER: str = "openai"  # "openai" | "gemini" | "ollama"
    LLM_API_KEY: str = ""
    LLM_MODEL: str = "gpt-4o-mini"
    LLM_BASE_URL: str = "https://api.openai.com/v1"
    LLM_TIMEOUT_SECONDS: int = 30
    LLM_DEMO_CACHE_ENABLED: bool = True

    # Fallback-first enhancement controls (Phase 5)
    LLM_ENHANCEMENT_ENABLED: bool = True
    # Hard ceiling before we give up on optional enhancement and keep rule-based results.
    LLM_ENHANCEMENT_TIMEOUT_SECONDS: float = 4.0
    LLM_MAX_RETRIES: int = 1
    LLM_RETRY_BACKOFF_SECONDS: float = 0.5
    # Controlled concurrency: never run more than N inference requests at once.
    LLM_MAX_CONCURRENCY: int = 1
    # After a provider failure, skip it for this many seconds (availability tracking).
    LLM_HEALTH_COOLDOWN_SECONDS: int = 60

    # Sandbox
    SANDBOX_DOCKER_IMAGE: str = "python:3.11-slim"
    SANDBOX_TIMEOUT_SECONDS: int = 5
    SANDBOX_MEMORY_LIMIT: str = "128m"
    SANDBOX_CPU_QUOTA: int = 50000
    SANDBOX_PIDS_LIMIT: int = 32
    SANDBOX_MAX_OUTPUT_BYTES: int = 16384

    # Paths
    PROMPTS_DIR: str = str(ROOT_DIR / "packages" / "prompts")
    EVAL_DIR: str = str(ROOT_DIR / "eval")

    @property
    def cors_origins_list(self) -> List[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]


@lru_cache()
def get_settings() -> Settings:
    return Settings()
