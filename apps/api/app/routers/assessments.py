from datetime import datetime, timezone
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, status

from app.core.database import get_database
from app.core.deps import get_current_user, require_roles
from app.core.errors import VeritasError
from app.schemas.assessment import (
    AssessmentCreate,
    AssessmentResponse,
    AssessmentUpdate,
)
from app.services.auth_service import ROLE_ADMIN, ROLE_FACULTY
from app.utils.oid import parse_object_id, serialize_doc

router = APIRouter(prefix="/assessments", tags=["assessments"])

FACULTY = (ROLE_FACULTY, ROLE_ADMIN)


async def _to_response(db, doc: Dict[str, Any]) -> AssessmentResponse:
    serialized = serialize_doc(doc)
    serialized["submission_count"] = await db.submissions.count_documents(
        {"assessment_id": serialized["id"]}
    )
    return AssessmentResponse(**serialized)


@router.post(
    "",
    response_model=AssessmentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_assessment(
    payload: AssessmentCreate,
    user: Dict[str, Any] = Depends(require_roles(*FACULTY)),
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
async def list_assessments(_: Dict[str, Any] = Depends(get_current_user)):
    db = get_database()
    cursor = db.assessments.find().sort("created_at", -1)
    items: List[AssessmentResponse] = []
    async for doc in cursor:
        items.append(await _to_response(db, doc))
    return items


@router.get("/{assessment_id}", response_model=AssessmentResponse)
async def get_assessment(
    assessment_id: str, _: Dict[str, Any] = Depends(get_current_user)
):
    db = get_database()
    oid = parse_object_id(assessment_id, "assessment_id")
    doc = await db.assessments.find_one({"_id": oid})
    if not doc:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")
    return await _to_response(db, doc)


@router.patch("/{assessment_id}", response_model=AssessmentResponse)
async def update_assessment(
    assessment_id: str,
    payload: AssessmentUpdate,
    _: Dict[str, Any] = Depends(require_roles(*FACULTY)),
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


@router.delete("/{assessment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_assessment(
    assessment_id: str, _: Dict[str, Any] = Depends(require_roles(*FACULTY))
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
