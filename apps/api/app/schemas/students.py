import re
from datetime import datetime
from typing import List, Literal, Optional
from pydantic import BaseModel, Field, field_validator

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _validate_email(value: str) -> str:
    value = (value or "").strip().lower()
    if not _EMAIL_RE.match(value):
        raise ValueError("A valid email address is required.")
    return value


class StudentResponse(BaseModel):
    id: str
    name: str
    email: str
    student_number: Optional[str] = None
    status: str = "active"
    university_id: Optional[str] = None
    university_name: Optional[str] = None
    submission_count: int = 0
    created_at: datetime
    last_login_at: Optional[datetime] = None


class StudentBulkCreateItem(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., max_length=200)
    student_number: Optional[str] = Field(default=None, max_length=60)

    _norm_email = field_validator("email")(_validate_email)


class StudentBulkCreateRequest(BaseModel):
    students: List[StudentBulkCreateItem] = Field(..., min_length=1, max_length=200)


class StudentBulkCreated(BaseModel):
    id: str
    name: str
    email: str
    student_number: Optional[str] = None
    temporary_password: str


class StudentBulkSkipped(BaseModel):
    email: str
    reason: str


class StudentBulkCreateResponse(BaseModel):
    created: List[StudentBulkCreated] = Field(default_factory=list)
    skipped: List[StudentBulkSkipped] = Field(default_factory=list)


class StudentStatusUpdate(BaseModel):
    status: Literal["active", "suspended"]
