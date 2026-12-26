"""Authentication domain service: collections, indexes, seeding, serialization."""

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from motor.motor_asyncio import AsyncIOMotorDatabase

from app.core.config import get_settings
from app.core.security import generate_secure_token, hash_password

USERS = "users"
UNIVERSITIES = "universities"
INVITATIONS = "invitations"

ROLE_STUDENT = "student"
ROLE_FACULTY = "faculty"
ROLE_ADMIN = "admin"


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def ensure_indexes(db: AsyncIOMotorDatabase) -> None:
    """Create indexes required for correct/unique behaviour."""
    await db[USERS].create_index("email", unique=True)
    await db[USERS].create_index("role")
    await db[UNIVERSITIES].create_index("name", unique=True)
    await db[INVITATIONS].create_index("token", unique=True)
    # Supporting indexes for the assessment workflow.
    await db.assessments.create_index("created_at")
    await db.submissions.create_index("assessment_id")
    await db.submissions.create_index("user_id")
    await db.submissions.create_index("student_identifier")
    await db.submissions.create_index("demo_sample_key")
    await db.viva_sessions.create_index("submission_id")
    await db.viva_sessions.create_index("source_hash")
    await db.questions.create_index("submission_id")
    await db.questions.create_index([("submission_id", 1), ("category", 1)])
    await db.practical_tasks.create_index("submission_id")
    await db.runs.create_index("practical_task_id")
    await db.evidence.create_index("submission_id")


async def _upsert_university(db, name: str, domain: Optional[str]) -> str:
    existing = await db[UNIVERSITIES].find_one({"name": name})
    if existing:
        return str(existing["_id"])
    res = await db[UNIVERSITIES].insert_one(
        {"name": name, "domain": domain, "created_at": _now()}
    )
    return str(res.inserted_id)


async def _upsert_user(
    db,
    *,
    email: str,
    name: str,
    password: str,
    role: str,
    university_id: Optional[str] = None,
    department: Optional[str] = None,
) -> str:
    existing = await db[USERS].find_one({"email": email})
    if existing:
        return str(existing["_id"])
    now = _now()
    doc = {
        "name": name,
        "email": email,
        "password_hash": hash_password(password),
        "role": role,
        "status": "active",
        "university_id": university_id,
        "student_number": None,
        "department": department,
        "created_at": now,
        "updated_at": now,
        "activated_at": now,
        "last_login_at": None,
    }
    res = await db[USERS].insert_one(doc)
    return str(res.inserted_id)


async def seed_defaults(db: AsyncIOMotorDatabase) -> None:
    """Idempotently seed a default university, an administrator, and a faculty
    activation invitation so the onboarding workflow is immediately usable."""
    settings = get_settings()

    university_id = await _upsert_university(
        db, "Northgate University", "university.edu"
    )

    if settings.SEED_DEFAULT_ADMIN:
        await _upsert_user(
            db,
            email=settings.ADMIN_EMAIL.lower(),
            name=settings.ADMIN_NAME,
            password=settings.ADMIN_PASSWORD,
            role=ROLE_ADMIN,
            university_id=university_id,
            department="Administration",
        )

    # Provide a reusable faculty activation invitation (genuine activation flow).
    token = settings.FACULTY_INVITE_TOKEN
    existing_invite = await db[INVITATIONS].find_one({"token": token})
    if not existing_invite:
        await db[INVITATIONS].insert_one(
            {
                "token": token,
                "role": ROLE_FACULTY,
                "university_id": university_id,
                "email": None,
                "used": False,
                "used_by": None,
                "created_at": _now(),
                "expires_at": _now()
                + timedelta(hours=settings.ACTIVATION_TOKEN_EXPIRE_HOURS),
            }
        )


async def create_invitation(
    db, *, university_id: str, role: str, email: Optional[str]
) -> Dict[str, Any]:
    settings = get_settings()
    token = generate_secure_token(24)
    now = _now()
    doc = {
        "token": token,
        "role": role,
        "university_id": university_id,
        "email": email,
        "used": False,
        "used_by": None,
        "created_at": now,
        "expires_at": now + timedelta(hours=settings.ACTIVATION_TOKEN_EXPIRE_HOURS),
    }
    await db[INVITATIONS].insert_one(doc)
    return doc


async def university_name_for(db, university_id: Optional[str]) -> Optional[str]:
    if not university_id:
        return None
    from app.utils.oid import parse_object_id

    try:
        oid = parse_object_id(university_id)
    except Exception:
        return None
    doc = await db[UNIVERSITIES].find_one({"_id": oid})
    return doc.get("name") if doc else None


async def serialize_user(db, user_doc: Dict[str, Any]) -> Dict[str, Any]:
    university_id = user_doc.get("university_id")
    return {
        "id": str(user_doc["_id"]),
        "name": user_doc.get("name", ""),
        "email": user_doc.get("email", ""),
        "role": user_doc.get("role", ROLE_STUDENT),
        "status": user_doc.get("status", "active"),
        "university_id": university_id,
        "university_name": await university_name_for(db, university_id),
        "student_number": user_doc.get("student_number"),
        "department": user_doc.get("department"),
        "created_at": user_doc.get("created_at", _now()),
        "activated_at": user_doc.get("activated_at"),
        "last_login_at": user_doc.get("last_login_at"),
    }
