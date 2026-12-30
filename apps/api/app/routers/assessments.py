from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Query, status

from app.core.database import get_database
from app.core.deps import get_current_user, require_roles
from app.core.errors import VeritasError
from app.schemas.assessment import (
    AssessmentCreate,
    AssessmentResponse,
    AssessmentUpdate,
)
from app.services.auth_service import ROLE_ADMIN, ROLE_FACULTY
from app.utils.access import is_privileged
from app.utils.oid import parse_object_id, serialize_doc

router = APIRouter(prefix="/assessments", tags=["assessments"])

# Authoring assessments is a *faculty* responsibility. Administrators monitor the
# institution but must not create or edit course assignments, so these endpoints
# deliberately do NOT accept the admin role.
AUTHOR = (ROLE_FACULTY,)


async def _to_response(db, doc: Dict[str, Any]) -> AssessmentResponse:
    serialized = serialize_doc(doc)
    serialized["submission_count"] = await db.submissions.count_documents(
        {"assessment_id": serialized["id"]}
    )
    return AssessmentResponse(**serialized)


async def _to_responses(db, docs: List[Dict[str, Any]]) -> List[AssessmentResponse]:
    """Serialize many assessments with a single grouped submission count.

    Avoids one ``count_documents`` round-trip per assessment so the faculty
    overview stays fast as the number of assessments grows.
    """
    if not docs:
        return []
    ids = [str(d["_id"]) for d in docs]
    counts: Dict[str, int] = {}
    pipeline = [
        {"$match": {"assessment_id": {"$in": ids}}},
        {"$group": {"_id": "$assessment_id", "n": {"$sum": 1}}},
    ]
    async for row in db.submissions.aggregate(pipeline):
        counts[row["_id"]] = row["n"]
    items: List[AssessmentResponse] = []
    for doc in docs:
        serialized = serialize_doc(doc)
        serialized["submission_count"] = counts.get(serialized["id"], 0)
        items.append(AssessmentResponse(**serialized))
    return items


def _faculty_scope_query(user: Dict[str, Any], scope: str | None) -> Dict[str, Any]:
    """Which assessments a reviewer can see.

    - Students never reach here (they use the published-only filter).
    - Admins see everything.
    - Faculty see assessments they own plus unassigned ones (``created_by``
      absent) so institution-wide/legacy content is never hidden, unless they
      explicitly request the full institution view with ``scope=all``.
    """
    if user.get("role") == ROLE_ADMIN or scope == "all":
        return {}
    return {"$or": [{"created_by": str(user["_id"])}, {"created_by": None}]}


@router.post(
    "",
    response_model=AssessmentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_assessment(
    payload: AssessmentCreate,
    user: Dict[str, Any] = Depends(require_roles(*AUTHOR)),
):
    db = get_database()
    doc = payload.model_dump()
    doc["created_by"] = str(user["_id"])
    doc["created_by_name"] = user.get("name")
    doc["created_at"] = datetime.now(timezone.utc)
    result = await db.assessments.insert_one(doc)
    created = await db.assessments.find_one({"_id": result.inserted_id})
    return await _to_response(db, created)


@router.get("", response_model=List[AssessmentResponse])
async def list_assessments(
    user: Dict[str, Any] = Depends(get_current_user),
    scope: Optional[str] = Query(default=None, description="Faculty: 'all' for the institution-wide view."),
):
    db = get_database()
    # Students only ever see published assessments; drafts stay faculty-only.
    if not is_privileged(user):
        query: Dict[str, Any] = {"status": "published"}
    else:
        query = _faculty_scope_query(user, scope)
    cursor = db.assessments.find(query).sort("created_at", -1)
    docs = [doc async for doc in cursor]
    return await _to_responses(db, docs)


@router.get("/{assessment_id}", response_model=AssessmentResponse)
async def get_assessment(
    assessment_id: str, user: Dict[str, Any] = Depends(get_current_user)
):
    db = get_database()
    oid = parse_object_id(assessment_id, "assessment_id")
    doc = await db.assessments.find_one({"_id": oid})
    if not doc:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")
    if not is_privileged(user) and doc.get("status") != "published":
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")
    return await _to_response(db, doc)


@router.patch("/{assessment_id}", response_model=AssessmentResponse)
async def update_assessment(
    assessment_id: str,
    payload: AssessmentUpdate,
    _: Dict[str, Any] = Depends(require_roles(*AUTHOR)),
):
    db = get_database()
    oid = parse_object_id(assessment_id, "assessment_id")
    existing = await db.assessments.find_one({"_id": oid})
    if not existing:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")

    updates = {k: v for k, v in payload.model_dump(exclude_unset=True).items()}
    if updates:
        updates["updated_at"] = datetime.now(timezone.utc)
        await db.assessments.update_one({"_id": oid}, {"$set": updates})
    updated = await db.assessments.find_one({"_id": oid})
    return await _to_response(db, updated)


@router.post(
    "/{assessment_id}/duplicate",
    response_model=AssessmentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def duplicate_assessment(
    assessment_id: str, user: Dict[str, Any] = Depends(require_roles(*AUTHOR))
):
    """Clone an assessment (rubric, requirements, deadline) as a fresh draft.

    Submissions, viva sessions and evidence are intentionally not copied so the
    clone starts clean; the title is suffixed with "(Copy)" and the status reset
    to ``draft`` so students cannot see it until faculty publish it.
    """
    db = get_database()
    oid = parse_object_id(assessment_id, "assessment_id")
    existing = await db.assessments.find_one({"_id": oid})
    if not existing:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")

    base_title = existing.get("title", "Assessment")
    clone_title = f"{base_title} (Copy)"[:200]
    clone = {
        "title": clone_title,
        "description": existing.get("description", ""),
        "programming_language": existing.get("programming_language", "python"),
        "requirements": existing.get("requirements", ""),
        "rubric_criteria": existing.get("rubric_criteria", []),
        "deadline": existing.get("deadline"),
        "status": "draft",
        "created_by": str(user["_id"]),
        "created_by_name": user.get("name"),
        "created_at": datetime.now(timezone.utc),
    }
    result = await db.assessments.insert_one(clone)
    created = await db.assessments.find_one({"_id": result.inserted_id})
    return await _to_response(db, created)


@router.delete("/{assessment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_assessment(
    assessment_id: str, _: Dict[str, Any] = Depends(require_roles(*AUTHOR))
):
    db = get_database()
    oid = parse_object_id(assessment_id, "assessment_id")
    existing = await db.assessments.find_one({"_id": oid})
    if not existing:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")

    # Cascade delete related workflow records so no orphan data remains.
    sub_ids: List[str] = [
        str(d["_id"])
        async for d in db.submissions.find({"assessment_id": assessment_id}, {"_id": 1})
    ]
    for sid in sub_ids:
        await db.viva_sessions.delete_many({"submission_id": sid})
        await db.questions.delete_many({"submission_id": sid})
        await db.evidence.delete_many({"submission_id": sid})
        task_ids = [
            str(t["_id"])
            async for t in db.practical_tasks.find({"submission_id": sid}, {"_id": 1})
        ]
        for tid in task_ids:
            await db.runs.delete_many({"practical_task_id": tid})
        await db.practical_tasks.delete_many({"submission_id": sid})
    await db.submissions.delete_many({"assessment_id": assessment_id})
    await db.assessments.delete_one({"_id": oid})
    return None
