"""Stored interview records. Only selected questions enter a thread."""

from typing import Annotated, Literal, Self

from pydantic import AfterValidator, BaseModel, Field, computed_field, model_validator

from app.generation.taxonomy import VERSION, QuestionType, Tag
from app.schemas.common import (
    Author,
    Body,
    Id,
    NoteKind,
    Phase,
    Profile,
    QuestionFields,
    Summary,
    Version,
)
from app.schemas.generation import (
    Catalog,
    NoteQuote,
    Number,
    PreparationSource,
    QuestionText,
    ReferenceAnswer,
    Topic,
    text,
    unique,
    unique_sources,
)
from app.schemas.generation import Section as DraftSection


class Note(BaseModel):
    note_revision: int
    id: Id
    position: int
    author: Author
    kind: NoteKind
    original_text: str
    text: str
    created_at: str
    updated_at: str


class CardDetails(Body):
    question_type: QuestionType | None = None
    tag_id: Tag | None = None
    reference_answer: ReferenceAnswer | None = None

    @model_validator(mode="after")
    def knowledge_only(self) -> Self:
        if self.reference_answer and self.question_type != QuestionType.KNOWLEDGE:
            raise ValueError("reference answer requires a knowledge question")
        return self

    def details_json(self) -> str:
        return self.model_dump_json(include=set(CardDetails.model_fields))


class Preparation(Body):
    revision: int
    basis: list[PreparationSource]


class StoredCard(CardDetails):
    preparation: Preparation | None = None


class FollowUp(Body):
    revision: Number
    note_id: Id
    evidence: Annotated[list[NoteQuote], AfterValidator(unique_sources)] = Field(
        min_length=1, max_length=3
    )


class Adoption(FollowUp):
    reason: Annotated[str, text(240)]


class Question(QuestionFields, StoredCard):
    follow_up: FollowUp | None = None
    id: Id
    thread_id: Id
    parent_id: Id | None
    position: int
    author: Author
    origin: Literal["handwritten", "prepared", "adopted"]
    notes: list[Note]

    @computed_field
    @property
    def answer_status(self) -> Literal["unasked", "unanswered", "answered"]:
        if any(note.kind == "answer" for note in self.notes):
            return "answered"
        return "unanswered" if self.asked else "unasked"


class Starter(StoredCard):
    id: Id
    position: int
    question: str
    cue: str
    recommended: bool
    author: Author


class Thread(BaseModel):
    id: Id
    position: int
    starter_id: Id | None
    status: Literal["open", "closed"]
    questions: list[Question] = Field(default_factory=list)


class Section(BaseModel):
    id: Id
    position: int
    title: str
    goal: str
    primary_tag_id: Tag | None
    secondary_tag_ids: list[Tag]
    starters: list[Starter] = Field(default_factory=list)
    threads: list[Thread] = Field(default_factory=list)


class Interview(BaseModel):
    jd_snapshot: str | None
    phase: Phase
    started_by: Author | None
    completed_by: Author | None
    id: Id
    number: int
    author: Author
    current_question_id: Id | None
    sections: list[Section]
    questions: list[Question]


class Candidate(Summary, Profile):
    control_revision: int
    taxonomy_version: Literal[VERSION] = VERSION
    interviews: list[Interview]


class Creation(Version):
    operation_id: Id


class NewSection(Creation, Topic):
    pass


class Authored(Creation):
    author: Author


class SaveOutline(Authored, Catalog):
    sections: list[DraftSection[PreparationSource]] = Field(min_length=1, max_length=6)

    @model_validator(mode="after")
    def distinct_questions(self) -> Self:
        unique([q.question.strip() for section in self.sections for q in section.starters])
        return self


class NewStarter(Authored, CardDetails):
    question: QuestionText
    cue: str = Field(default="", max_length=120)
    question_type: QuestionType
    tag_id: Tag
    recommended: bool = False


class FromStarter(Authored):
    starter_id: Id


class HandwrittenRoot(Authored, CardDetails, QuestionFields):
    pass


class Child(Authored, CardDetails, QuestionFields):
    # Omitting absent provenance keeps the receipt fingerprint stable across upgrades.
    follow_up: Adoption | None = Field(default=None, exclude_if=lambda value: value is None)
    parent_id: Id
    origin: Literal["handwritten", "adopted"]
    question: str = Field(max_length=1000, pattern=r"\S")

    @model_validator(mode="after")
    def validate_adoption(self) -> Self:
        if self.origin == "adopted" and (self.question_type is None or self.tag_id is None):
            raise ValueError("adopted question requires a type and tag")
        if source := self.follow_up:
            if self.origin != "adopted" or self.asked:
                raise ValueError("adopt the preview before marking it asked")
            if not self.cue.strip() or len(self.cue) > 120 or len(self.question) > 200:
                raise ValueError("invalid generated card")
            first = source.evidence[0]
            if first.note_id != source.note_id or first.question_id != self.parent_id:
                raise ValueError("first citation must identify the focal answer on the parent")
        return self


class ThreadState(Version):
    status: Literal["open", "closed"]


class LiveQuestion(Version):
    current_question_id: Id | None
