from datetime import datetime
from typing import List, Literal, Optional
from pydantic import BaseModel, Field, model_validator


class RubricCriterion(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    description: str = Field(..., min_length=5, max_length=500)
    weight: Optional[float] = Field(default=None, ge=0, le=100)


def _validate_weights(criteria: List[RubricCriterion]) -> List[RubricCriterion]:
    """If any weight is provided, require all to be provided and total 100%."""
    weights = [c.weight for c in criteria]
    if all(w is None for w in weights):
        return criteria
    if any(w is None for w in weights):
        raise ValueError("Either provide weights for every criterion or for none.")
    total = sum(w for w in weights if w is not None)
    if abs(total - 100) > 0.01:
        raise ValueError(f"Rubric weights must total 100%. Current total: {total}%.")
    return criteria


class AssessmentCreate(BaseModel):
    title: str = Field(..., min_length=3, max_length=200)
    description: str = Field(..., min_length=10, max_length=3000)
    programming_language: Literal["python"] = "python"
    requirements: str = Field(default="", max_length=3000)
    rubric_criteria: List[RubricCriterion] = Field(..., min_length=3, max_length=5)
    status: Literal["draft", "published", "archived"] = "published"
    deadline: Optional[datetime] = None

    @model_validator(mode="after")
    def _check_weights(self):
        _validate_weights(self.rubric_criteria)
        return self


class AssessmentUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=3, max_length=200)
    description: Optional[str] = Field(default=None, min_length=10, max_length=3000)
    requirements: Optional[str] = Field(default=None, max_length=3000)
    rubric_criteria: Optional[List[RubricCriterion]] = Field(default=None, min_length=3, max_length=5)
    status: Optional[Literal["draft", "published", "archived"]] = None
    deadline: Optional[datetime] = None

    @model_validator(mode="after")
    def _check_weights(self):
        if self.rubric_criteria is not None:
            _validate_weights(self.rubric_criteria)
        return self


class AssessmentResponse(BaseModel):
    id: str
    title: str
    description: str
    programming_language: str
    requirements: str = ""
    rubric_criteria: List[RubricCriterion]
    created_at: datetime
    deadline: Optional[datetime] = None
    status: str
    submission_count: Optional[int] = 0
    # Ownership, surfaced so reviewers can tell which queue an assessment
    # belongs to (their own vs unassigned/institution-wide).
    created_by: Optional[str] = None
    created_by_name: Optional[str] = None
