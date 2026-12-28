import json
from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, field_validator
from typing import Literal

from app.models.enums import CaseStatus, RiskLevel
from app.schemas.common import ORMModel


class PCOSPredictRequest(BaseModel):
    age: int = Field(ge=10, le=60)
    bmi: float = Field(gt=0, le=80)
    cycle: Literal[2, 4] = Field(description="Dataset encoding: 2 or 4 (kept neutral; no clinical label assigned)")
    # Field name kept for API compatibility, but this is PERIOD DURATION (days of bleeding):
    # the model's training column "Cycle length(days)" holds 0-12 bleeding days.
    cycle_length: int = Field(
        ge=1,
        le=15,
        description="Period duration: number of days of menstrual bleeding (not the gap between periods).",
    )
    weight_gain: bool
    hair_growth: bool
    skin_darkening: bool
    hair_loss: bool
    pimples: bool

class PCOSPredictionUpdate(BaseModel):
    recommendations: str | None = Field(default=None, max_length=5000)


class PCOSFactorRead(BaseModel):
    feature: str
    value: float
    shap_value: float = Field(description="SHAP contribution to the PCOS probability (positive raises risk).")


def parse_pcos_factors(value: object) -> list[dict] | None:
    """Stored as JSON text; older screenings have no factors (None)."""
    if value is None or value == "":
        return None
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return None
    return value if isinstance(value, list) else None


class PCOSPredictionRead(ORMModel):
    id: UUID
    risk_level: RiskLevel
    probability: float
    recommendations: str
    top_factors: list[PCOSFactorRead] | None = None
    created_at: datetime

    @field_validator("top_factors", mode="before")
    @classmethod
    def _parse_factors(cls, value: object) -> list[dict] | None:
        return parse_pcos_factors(value)


class PPDAssessmentRequest(BaseModel):
    answers: list[int] = Field(min_length=10, max_length=10)
    journal_text: str | None = Field(default=None, max_length=5000)

    @field_validator("answers")
    @classmethod
    def validate_answers(cls, answers: list[int]) -> list[int]:
        if any(answer < 0 or answer > 3 for answer in answers):
            raise ValueError("Each EPDS answer must be between 0 and 3")
        return answers


class PPDAssessmentUpdate(BaseModel):
    sentiment: str | None = Field(default=None, max_length=40)


class PPDAssessmentRead(ORMModel):
    id: UUID
    epds_score: int
    sentiment: str
    risk_level: RiskLevel
    created_at: datetime


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=5000)
    language: str = Field(default="en", min_length=2, max_length=16)
    session_id: UUID | None = None


class ChatUpdate(BaseModel):
    response: str | None = Field(default=None, max_length=5000)


class CaregiverContentCreate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(min_length=1)
    video_url: str | None = Field(default=None, max_length=500)
    category: str = Field(min_length=1, max_length=80)


class CaregiverContentUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = Field(default=None, min_length=1)
    video_url: str | None = Field(default=None, max_length=500)
    category: str | None = Field(default=None, min_length=1, max_length=80)


class ChatSourceRead(BaseModel):
    id: str
    title: str
    kind: Literal["medical_corpus", "internal_knowledge"]
    page: str | None = None
    section: str | None = None
    publisher: str | None = None
    publication_date: str | None = None
    source: str | None = None


class ChatRead(ORMModel):
    id: UUID
    session_id: UUID | None = None
    message: str
    response: str
    language: str
    created_at: datetime
    sources: list[ChatSourceRead] = Field(default_factory=list)


class CaregiverContentRead(ORMModel):
    id: UUID
    title: str
    description: str
    video_url: str | None
    category: str
    created_at: datetime


class AlertRequest(BaseModel):
    user_id: UUID
    message: str = Field(min_length=1, max_length=500)


class AlertRead(ORMModel):
    id: UUID
    user_id: UUID
    message: str
    sent_status: str
    sent_at: datetime | None


class AlertUpdate(BaseModel):
    sent_status: str = Field(min_length=1, max_length=40)


class HighRiskCaseRead(ORMModel):
    id: UUID
    user_id: UUID
    risk_type: str
    risk_level: RiskLevel
    assigned_worker_id: UUID | None
    status: str
    created_at: datetime


class HighRiskCaseUpdate(BaseModel):
    assigned_worker_id: UUID | None = None
    status: CaseStatus | None = None
