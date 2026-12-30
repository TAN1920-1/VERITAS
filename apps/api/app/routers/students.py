"""Faculty/admin bulk student management (Part 2.B.10).

Lets instructors see their roster, import students in bulk (generating a
one-time temporary password each), and enable/disable accounts. Kept strictly
within the caller's university where one is set.
"""

import re
import secrets
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Query

from app.core.database import get_database
from app.core.deps import require_roles
from app.core.errors import VeritasError
from app.core.security import hash_password
from app.schemas.students import (
    StudentBulkCreateRequest,
    StudentBulkCreateResponse,
    StudentBulkCreated,
    StudentBulkSkipped,
    StudentResponse,
    StudentStatusUpdate,
)
from app.services import auth_service as svc
from app.utils.oid import parse_object_id

router = APIRouter(prefix="/students", tags=["students"])

FACULTY = (svc.ROLE_FACULTY, svc.ROLE_ADMIN)


def _scope_query(user: Dict[str, Any]) -> Dict[str, Any]:
    """Restrict the roster to the caller's university when they belong to one."""
    query: Dict[str, Any] = {"role": svc.ROLE_STUDENT}
    university_id = user.get("university_id")
    if university_id:
        query["university_id"] = university_id
    return query


async def _submission_counts(db, user_ids: List[str]) -> Dict[str, int]:
    if not user_ids:
        return {}
    counts: Dict[str, int] = {}
    cursor = db.submissions.aggregate(
        [
            {"$match": {"user_id": {"$in": user_ids}}},
            {"$group": {"_id": "$user_id", "n": {"$sum": 1}}},
        ]
    )
    async for row in cursor:
        counts[row["_id"]] = int(row["n"])
    return counts


async def _to_response(
    db, doc: Dict[str, Any], counts: Dict[str, int]
) -> StudentResponse:
    uid = str(doc["_id"])
    return StudentResponse(
        id=uid,
        name=doc.get("name", ""),
        email=doc.get("email", ""),
        student_number=doc.get("student_number"),
        status=doc.get("status", "active"),
        university_id=doc.get("university_id"),
        university_name=await svc.university_name_for(db, doc.get("university_id")),
        submission_count=counts.get(uid, 0),
        created_at=doc.get("created_at") or datetime.now(timezone.utc),
        last_login_at=doc.get("last_login_at"),
    )


@router.get("", response_model=List[StudentResponse])
async def list_students(
    user: Dict[str, Any] = Depends(require_roles(*FACULTY)),
    q: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
):
    """Roster of student accounts, newest first, with submission counts."""
    db = get_database()
    query = _scope_query(user)
    if status_filter:
        query["status"] = status_filter
    if q:
        needle = re.escape(q.strip())
        query["$or"] = [
            {"name": {"$regex": needle, "$options": "i"}},
            {"email": {"$regex": needle, "$options": "i"}},
            {"student_number": {"$regex": needle, "$options": "i"}},
        ]

    docs = [d async for d in db[svc.USERS].find(query).sort("created_at", -1)]
    counts = await _submission_counts(db, [str(d["_id"]) for d in docs])
    return [await _to_response(db, d, counts) for d in docs]


@router.post("/bulk", response_model=StudentBulkCreateResponse, status_code=201)
async def bulk_create_students(
    payload: StudentBulkCreateRequest,
    user: Dict[str, Any] = Depends(require_roles(*FACULTY)),
):
    """Create student accounts from a list, skipping duplicates.

    Each created account receives a unique one-time temporary password that the
    instructor hands to the student; the password is returned exactly once.
    """
    db = get_database()
    university_id = user.get("university_id")

    created: List[StudentBulkCreated] = []
    skipped: List[StudentBulkSkipped] = []
    seen: set[str] = set()

    for item in payload.students:
        email = item.email.lower().strip()
        if email in seen:
            skipped.append(StudentBulkSkipped(email=email, reason="duplicate in request"))
            continue
        seen.add(email)

        if await db[svc.USERS].find_one({"email": email}):
            skipped.append(StudentBulkSkipped(email=email, reason="account already exists"))
            continue

        temporary_password = f"Vs-{secrets.token_urlsafe(9)}"
        now = datetime.now(timezone.utc)
        doc = {
            "name": item.name.strip(),
            "email": email,
            "password_hash": hash_password(temporary_password),
            "role": svc.ROLE_STUDENT,
            "status": "active",
            "university_id": university_id,
            "student_number": (item.student_number or "").strip() or None,
            "department": None,
            "created_at": now,
            "updated_at": now,
            "activated_at": now,
            "last_login_at": None,
        }
        res = await db[svc.USERS].insert_one(doc)
        created.append(
            StudentBulkCreated(
                id=str(res.inserted_id),
                name=doc["name"],
                email=email,
                student_number=doc["student_number"],
                temporary_password=temporary_password,
            )
        )

    return StudentBulkCreateResponse(created=created, skipped=skipped)


@router.patch("/{student_id}/status", response_model=StudentResponse)
async def set_student_status(
    student_id: str,
    payload: StudentStatusUpdate,
    user: Dict[str, Any] = Depends(require_roles(*FACULTY)),
):
    """Enable or suspend a student account within the caller's scope."""
    db = get_database()
    oid = parse_object_id(student_id, "student_id")
    doc = await db[svc.USERS].find_one({"_id": oid, "role": svc.ROLE_STUDENT})
    if not doc:
        raise VeritasError("Student not found.", status_code=404, code="NOT_FOUND")

    scope = _scope_query(user)
    if scope.get("university_id") and doc.get("university_id") != scope["university_id"]:
        raise VeritasError("Student not found.", status_code=404, code="NOT_FOUND")

    await db[svc.USERS].update_one(
        {"_id": oid},
        {"$set": {"status": payload.status, "updated_at": datetime.now(timezone.utc)}},
    )
    updated = await db[svc.USERS].find_one({"_id": oid})
    counts = await _submission_counts(db, [student_id])
    return await _to_response(db, updated, counts)
