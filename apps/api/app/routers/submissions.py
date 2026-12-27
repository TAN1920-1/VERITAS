from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile, status

from app.core.config import PROCTORING_FLAG_THRESHOLD, PROCTORING_SUSPENSION_THRESHOLD
from app.core.database import get_database
from app.core.deps import require_roles
from app.core.errors import VeritasError
from app.schemas.analysis import AnalysisResponse, ASTSummary
from app.schemas.submission import (
    ProctoringEventInput,
    ProctoringStatusResponse,
    SubmissionResponse,
)
from app.services.analysis_service import run_submission_analysis
from app.services.auth_service import ROLE_ADMIN, ROLE_FACULTY, ROLE_STUDENT
from app.utils.access import ensure_submission_access, is_privileged
from app.utils.oid import parse_object_id, serialize_doc

router = APIRouter(prefix="/submissions", tags=["submissions"])

MAX_FILE_BYTES = 100 * 1024  # 100 KB


def _proctoring_count(doc: dict) -> int:
    return int(doc.get("proctoring_violation_count", 0) or 0)


async def _enrich_submission(db, doc: dict) -> SubmissionResponse:
    s = serialize_doc(doc)
    sub_id = s["id"]

    if s.get("assessment_id"):
        try:
            a_doc = await db.assessments.find_one({"_id": parse_object_id(s["assessment_id"])})
            if a_doc:
                s["assessment_title"] = a_doc.get("title")
        except Exception:
            pass

    viva = await db.viva_sessions.find_one({"submission_id": sub_id})
    s["viva_status"] = viva.get("session_status") if viva else "not_started"

    task = await db.practical_tasks.find_one({"submission_id": sub_id})
    if task:
        latest_run = await db.runs.find_one(
            {"practical_task_id": str(task["_id"])}, sort=[("created_at", -1)]
        )
        if latest_run:
            s["practical_status"] = "passed" if latest_run.get("passed") else "attempted"
        else:
            s["practical_status"] = "generated"
    else:
        s["practical_status"] = "not_started"

    ev = await db.evidence.find_one({"submission_id": sub_id})
    if ev:
        s["evidence_status"] = ev.get("faculty_decision", {}).get("overall_decision", "pending")
    else:
        s["evidence_status"] = "not_generated"

    count = _proctoring_count(doc)
    s["proctoring_violation_count"] = count
    s["proctoring_flagged"] = count >= PROCTORING_FLAG_THRESHOLD
    s["proctoring_suspended"] = count >= PROCTORING_SUSPENSION_THRESHOLD

    return SubmissionResponse(**s)


@router.post("", response_model=SubmissionResponse, status_code=status.HTTP_201_CREATED)
async def create_submission(
    user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT)),
    assessment_id: str = Form(...),
    student_identifier: Optional[str] = Form(default=None),
    explanation: str = Form(..., min_length=10, max_length=5000),
    proctoring_violation_count: int = Form(default=0),
    file: UploadFile = File(...),
):
    db = get_database()
    a_oid = parse_object_id(assessment_id, "assessment_id")
    assessment = await db.assessments.find_one({"_id": a_oid})
    if not assessment:
        raise VeritasError("Assessment not found.", status_code=404, code="NOT_FOUND")

    filename = file.filename or ""
    if not filename.lower().endswith(".py"):
        raise VeritasError(
            "Only Python (.py) files are accepted.",
            status_code=400,
            code="INVALID_FILE_TYPE",
        )
    if assessment.get("deadline"):
        deadline = assessment["deadline"]
        if deadline.tzinfo is None:
            deadline = deadline.replace(tzinfo=timezone.utc)
        if deadline < datetime.now(timezone.utc):
            raise VeritasError(
                "The deadline for this assessment has passed.",
                status_code=400,
                code="DEADLINE_PASSED",
            )

    raw_bytes = await file.read()
    if len(raw_bytes) == 0:
        raise VeritasError(
            "Uploaded Python file is empty.", status_code=400, code="EMPTY_FILE"
        )
    if len(raw_bytes) > MAX_FILE_BYTES:
        raise VeritasError(
            f"File exceeds maximum allowed size of {MAX_FILE_BYTES // 1024} KB.",
            status_code=413,
            code="FILE_TOO_LARGE",
        )

    try:
        source_code = raw_bytes.decode("utf-8")
    except UnicodeDecodeError:
        raise VeritasError(
            "File must be valid UTF-8 encoded Python source code.",
            status_code=400,
            code="INVALID_ENCODING",
        )

    identifier = (student_identifier or "").strip() or user.get("name") or user.get("email")
    doc = {
        "assessment_id": assessment_id,
        "user_id": str(user["_id"]),
        "student_identifier": identifier,
        "student_name": user.get("name"),
        "student_email": user.get("email"),
        "original_filename": filename,
        "source_code": source_code,
        "explanation": explanation.strip(),
        "artifact_summary": None,
        "identified_concepts": [],
        "ai_summary": None,
        "submitted_at": datetime.now(timezone.utc),
        "analysis_status": "pending",
        "is_demo_sample": False,
        "demo_sample_key": None,
        "proctoring_violation_count": max(0, proctoring_violation_count),
        "proctoring_events": [],
    }
    res = await db.submissions.insert_one(doc)
    created = await db.submissions.find_one({"_id": res.inserted_id})
    return await _enrich_submission(db, created)


@router.get("", response_model=List[SubmissionResponse])
async def list_submissions(
    user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT, ROLE_FACULTY, ROLE_ADMIN)),
    assessment_id: Optional[str] = Query(default=None),
    student_identifier: Optional[str] = Query(default=None),
):
    db = get_database()
    query: dict = {}
    if assessment_id:
        query["assessment_id"] = assessment_id
    if is_privileged(user):
        if student_identifier:
            query["student_identifier"] = student_identifier
    else:
        query["user_id"] = str(user["_id"])

    cursor = db.submissions.find(query).sort("submitted_at", -1)
    results: List[SubmissionResponse] = []
    async for doc in cursor:
        results.append(await _enrich_submission(db, doc))
    return results


async def _load_submission(db, submission_id: str) -> dict:
    oid = parse_object_id(submission_id, "submission_id")
    doc = await db.submissions.find_one({"_id": oid})
    if not doc:
        raise VeritasError("Submission not found.", status_code=404, code="NOT_FOUND")
    return doc


@router.get("/{submission_id}", response_model=SubmissionResponse)
async def get_submission(
    submission_id: str,
    user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT, ROLE_FACULTY, ROLE_ADMIN)),
):
    db = get_database()
    doc = await _load_submission(db, submission_id)
    ensure_submission_access(user, doc)
    return await _enrich_submission(db, doc)


@router.post("/{submission_id}/analyze", response_model=AnalysisResponse)
async def analyze_submission(
    submission_id: str,
    user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT, ROLE_FACULTY, ROLE_ADMIN)),
):
    db = get_database()
    oid = parse_object_id(submission_id, "submission_id")
    doc = await db.submissions.find_one({"_id": oid})
    if not doc:
        raise VeritasError("Submission not found.", status_code=404, code="NOT_FOUND")
    ensure_submission_access(user, doc)

    result = await run_submission_analysis(
        source_code=doc["source_code"],
        explanation=doc["explanation"],
        demo_sample_key=doc.get("demo_sample_key"),
    )

    await db.submissions.update_one(
        {"_id": oid},
        {
            "$set": {
                "analysis_status": result["analysis_status"],
                "artifact_summary": result["artifact_summary"],
                "identified_concepts": result["identified_concepts"],
                "ai_summary": result["ai_summary"],
            }
        },
    )

    return AnalysisResponse(
        submission_id=submission_id,
        analysis_status=result["analysis_status"],
        ast_summary=ASTSummary(**result["artifact_summary"]),
        ai_summary=result["ai_summary"],
        identified_concepts=result["identified_concepts"],
        llm_source=result["llm_source"],
    )


@router.post("/{submission_id}/proctoring", response_model=ProctoringStatusResponse)
async def record_proctoring_event(
    submission_id: str,
    payload: ProctoringEventInput,
    user: Dict[str, Any] = Depends(require_roles(ROLE_STUDENT, ROLE_FACULTY, ROLE_ADMIN)),
):
    """Record a focus/tab-switch violation for an active student session.

    The browser cannot truly block tab/window switching, so VERITAS records each
    violation (with a server-side timestamp) and flags the submission for faculty
    review once the count crosses ``PROCTORING_FLAG_THRESHOLD``.
    """
    db = get_database()
    doc = await _load_submission(db, submission_id)
    ensure_submission_access(user, doc)

    event = {
        "event_type": payload.event_type,
        "context": payload.context,
        "detail": payload.detail,
        "occurred_at": datetime.now(timezone.utc),
    }
    await db.submissions.update_one(
        {"_id": doc["_id"]},
        {
            "$push": {"proctoring_events": event},
            "$inc": {"proctoring_violation_count": 1},
        },
    )
    updated = await db.submissions.find_one({"_id": doc["_id"]})
    count = _proctoring_count(updated or {})
    return ProctoringStatusResponse(
        violation_count=count,
        flagged=count >= PROCTORING_FLAG_THRESHOLD,
        suspended=count >= PROCTORING_SUSPENSION_THRESHOLD,
    )
