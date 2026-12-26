import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict
from fastapi import APIRouter, Depends
from app.core.config import get_settings
from app.core.database import get_database
from app.core.deps import require_roles
from app.services.auth_service import ROLE_ADMIN, ROLE_FACULTY

router = APIRouter(prefix="/demo", tags=["demo"])


@router.post("/seed")
async def seed_demo_data(
    _: Dict[str, Any] = Depends(require_roles(ROLE_FACULTY, ROLE_ADMIN))
):
    """
    Idempotently seed one demo assessment and three sample submissions (Samples A, B, C).
    """
    db = get_database()
    settings = get_settings()
    eval_dir = Path(settings.EVAL_DIR)

    # 1. Upsert Demo Assessment
    demo_title = "CS201: Algorithms & Data Structures Verification"
    existing_assessment = await db.assessments.find_one({"title": demo_title})
    if existing_assessment:
        assessment_id = str(existing_assessment["_id"])
    else:
        a_doc = {
            "title": demo_title,
            "description": (
                "Implement an algorithmic Python module with clear time/space complexity "
                "and be prepared to explain edge cases, data structure choices, and modify "
                "your code during practical verification."
            ),
            "programming_language": "python",
            "requirements": (
                "1. Implement core algorithm in clean Python functions.\n"
                "2. Handle empty or edge-case inputs safely.\n"
                "3. Document your design choices in the written explanation."
            ),
            "rubric_criteria": [
                {
                    "name": "Algorithmic Logic & Correctness",
                    "description": "Demonstrates accurate understanding of control flow, base cases, and edge-case behavior.",
                    "weight": 30,
                },
                {
                    "name": "Data Structure & Complexity Reasoning",
                    "description": "Explains why chosen data structures and time/space trade-offs are appropriate.",
                    "weight": 25,
                },
                {
                    "name": "Practical Code Modification",
                    "description": "Successfully adapts and verifies the submitted code under new requirements in the sandbox.",
                    "weight": 30,
                },
                {
                    "name": "Code Structure & Clarity",
                    "description": "Written explanation aligns with actual code structure, modularity, and naming.",
                    "weight": 15,
                },
            ],
            "created_at": datetime.now(timezone.utc),
            "status": "published",
        }
        res = await db.assessments.insert_one(a_doc)
        assessment_id = str(res.inserted_id)

    samples_meta = [
        {
            "key": "sample_a",
            "student_identifier": "alex.chen (Sample A - Student-Written)",
            "filename": "binary_search_range.py",
            "explanation": (
                "I wrote two binary search helpers: find_first and find_last. Both keep left and right "
                "pointers and narrow down even after finding target so we get the leftmost and rightmost "
                "indices in O(log n) time. count_occurrences subtracts them."
            ),
        },
        {
            "key": "sample_b",
            "student_identifier": "priya.nair (Sample B - AI-Assisted, Understands)",
            "filename": "lru_cache.py",
            "explanation": (
                "I used an AI assistant to help structure the OrderedDict-based LRUCache class, and I "
                "verified how move_to_end maintains recency in O(1) time. On get(), if the key exists we "
                "mark it most recently used; on put(), we update or insert and popitem(last=False) when full."
            ),
        },
        {
            "key": "sample_c",
            "student_identifier": "jordan.lee (Sample C - AI-Assisted, Gaps)",
            "filename": "dijkstra_router.py",
            "explanation": (
                "This code finds shortest paths in a graph using a dictionary and heapq. I generated the "
                "structure and tested it on a small sample graph."
            ),
        },
    ]

    seeded_submissions = []
    for meta in samples_meta:
        existing_sub = await db.submissions.find_one({"demo_sample_key": meta["key"]})
        if existing_sub:
            seeded_submissions.append(
                {
                    "id": str(existing_sub["_id"]),
                    "demo_sample_key": meta["key"],
                    "student_identifier": existing_sub["student_identifier"],
                }
            )
            continue

        sample_file = eval_dir / "samples" / meta["filename"]
        source_code = sample_file.read_text(encoding="utf-8")
        sub_doc = {
            "assessment_id": assessment_id,
            "student_identifier": meta["student_identifier"],
            "original_filename": meta["filename"],
            "source_code": source_code,
            "explanation": meta["explanation"],
            "artifact_summary": None,
            "identified_concepts": [],
            "ai_summary": None,
            "submitted_at": datetime.now(timezone.utc),
            "analysis_status": "pending",
            "is_demo_sample": True,
            "demo_sample_key": meta["key"],
        }
        res = await db.submissions.insert_one(sub_doc)
        seeded_submissions.append(
            {
                "id": str(res.inserted_id),
                "demo_sample_key": meta["key"],
                "student_identifier": meta["student_identifier"],
            }
        )

    return {
        "assessment_id": assessment_id,
        "seeded_submissions": seeded_submissions,
    }
