"""Public API types. Persisted entities always have server-assigned IDs."""

from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

Id = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$")]
Author = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]


class Body(BaseModel, extra="forbid"):
    pass


class Workspace(BaseModel):
    token: str


class Version(Body):
    revision: int = Field(ge=1, le=2**63 - 2, strict=True)


class Receipt(Version):
    id: Id


class Profile(Body):
    label: str = Field(max_length=80)
    jd: str = Field(default="", max_length=12000)
    cv: str = Field(default="", max_length=24000)


class Retryable(Body):
    operation_id: Id | None = None


class NewInterviewer(Retryable):
    name: Author


class Interviewer(BaseModel):
    id: Id
    name: Author


Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class NewJob(Retryable):
    title: Title
    jd: str = Field(default="", max_length=12000)


class EditJob(Version):
    jd: str = Field(max_length=12000)


class Job(Receipt):
    title: Title
    jd: str


Disposition = Literal["active", "hired", "rejected"]
Phase = Literal["draft", "prepared", "started", "completed"]


class SetDisposition(Version):
    status: Disposition


class SetPhase(Version):
    reviewed_jd: bool = Field(default=False, strict=True)
    phase: Literal["started", "completed"]
    author: Author


class NewCandidate(Profile, Retryable):
    # Preserve pre-directory creation fingerprints for receipt replays.
    job_id: Id | None = Field(default=None, exclude_if=lambda value: value is None)


class ReplaceProfile(Profile, Version):
    job_id: Id | None = None


class StartInterview(Version, Retryable):
    author: Author


class QuestionFields(Body):
    question: str = Field(max_length=1000)
    cue: str = Field(default="", max_length=500)
    asked: bool = False


class NewQuestion(QuestionFields, Version, Retryable):
    author: Author | None = None
    parent_id: Id | None = None


class ReplaceQuestion(QuestionFields, Version):
    pass


class NoteText(Version):
    # Keep old request fingerprints when the per-note check is omitted.
    note_revision: int | None = Field(
        default=None, strict=True, ge=0, exclude_if=lambda v: v is None
    )
    text: str = Field(min_length=1, max_length=20000, pattern=r"\S")


NoteKind = Literal["answer", "uncertainty", "impression"]


class NewNote(NoteText, Retryable):
    note_revision: int | None = Field(
        default=None, strict=True, ge=0, le=0, exclude_if=lambda v: v is None
    )
    kind: NoteKind = "answer"
    author: Author


class Summary(Receipt):
    label: str
    job_id: Id | None
    status: Disposition


class DirectoryEntry(Summary):
    interview_id: Id | None
    number: int | None
    phase: Phase | None


class ErrorResponse(BaseModel):
    detail: str | list[dict]


ERRORS = {
    401: "Missing or unknown workspace bearer token.",
    404: "Record missing, not owned by this workspace, or mismatched parent.",
    409: "Revision, operation ID or lifecycle conflict. Reconcile against the latest snapshot.",
    413: "Model context too large.",
    422: "Invalid request, insufficient evidence, or unsupported quote.",
    502: "Model request failed or returned invalid output.",
    503: "Generation is not configured. Record operations remain available.",
}


def errors(*codes: int):
    return {code: {"description": ERRORS[code], "model": ErrorResponse} for code in codes}
