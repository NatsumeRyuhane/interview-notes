"""Keep drafts, model-local references and server-resolved IDs separate."""

from typing import Annotated, Literal, Self

from pydantic import AfterValidator, ConfigDict, Field, StringConstraints, model_validator

from app.generation.taxonomy import VERSION, QuestionType, Tag
from app.schemas.common import Author, Body, Id


def text(limit: int) -> StringConstraints:
    return StringConstraints(pattern=r"\S", max_length=limit)


def unique[T](values: list[T]) -> list[T]:
    if len(values) != len(set(values)):
        raise ValueError("duplicate value")
    return values


Number = Annotated[int, Field(strict=True, ge=1, le=2**53 - 1)]
QuestionRef = Annotated[str, StringConstraints(pattern=r"^q[1-9][0-9]*$", max_length=12)]
NoteRef = Annotated[str, StringConstraints(pattern=r"^n[1-9][0-9]*$", max_length=12)]
Tags = Annotated[list[Tag], AfterValidator(unique), Field(json_schema_extra={"uniqueItems": True})]
Quote = Annotated[str, text(160)]
QuestionText = Annotated[str, text(200)]


class Target(Body):
    candidate_id: Id
    interview_id: Id
    revision: Number
    request_seq: Number


class PrepareRequest(Target):
    priority_tag_ids: Tags = Field(default_factory=list)


class FollowTarget(Target):
    section_id: Id
    thread_id: Id
    question_id: Id
    note_id: Id


class PreviousSuggestion(Body):
    tag_id: Tag
    question: QuestionText


# The client flattens all groups for this focus. The serialized input budget still applies.
PreviousGroup = list[PreviousSuggestion]


class FollowRequest(FollowTarget):
    previous_suggestions: PreviousGroup = Field(default_factory=list)


class Topic(Body):
    title: Annotated[str, text(60)]
    goal: Annotated[str, text(160)]
    primary_tag_id: Tag
    secondary_tag_ids: Tags

    @model_validator(mode="after")
    def distinct_tags(self) -> Self:
        if self.primary_tag_id in self.secondary_tag_ids:
            raise ValueError("primary tag repeated")
        return self


class Note(Body):
    ref: NoteRef
    author: Author
    text: Annotated[str, text(20000)]


class Uncertainty(Body):
    # No reference: a recorder's doubt may prompt clarification, never support a quote.
    author: Author
    text: Annotated[str, text(20000)]


class Turn(Body):
    ref: QuestionRef
    question: Annotated[str, text(1000)] | None
    notes: list[Note]
    question_author: Author | None = None
    uncertainties: list[Uncertainty] = Field(default_factory=list)


class PriorTurn(Turn):
    pass


class PriorRound(Body):
    number: Number
    author: Author
    turns: list[PriorTurn] = Field(min_length=1)


class Catalog(Body):
    taxonomy_version: Literal[VERSION]


class Context(Catalog):
    allowed_tag_ids: Tags = Field(min_length=1)


def check_refs(turns: list[Turn]) -> None:
    # The same short ref must never resolve to two sources within one request.
    unique([turn.ref for turn in turns])
    unique([note.ref for turn in turns for note in turn.notes])


class PrepareContext(Context):
    model_config = ConfigDict(
        json_schema_extra={
            "anyOf": [{"properties": {field: {"type": "string"}}} for field in ("jd", "cv")]
        }
    )

    jd: Annotated[str, text(12000)] | None
    cv: Annotated[str, text(24000)] | None
    priority_tag_ids: Tags
    prior_rounds: list[PriorRound]

    @model_validator(mode="after")
    def valid_sources(self) -> Self:
        if self.jd is None and self.cv is None:
            raise ValueError("JD or CV required")
        if not set(self.priority_tag_ids).issubset(self.allowed_tag_ids):
            raise ValueError("disallowed priority")
        unique([r.number for r in self.prior_rounds])
        check_refs([turn for r in self.prior_rounds for turn in r.turns])
        return self


class Focus(Body):
    question_ref: QuestionRef
    note_ref: NoteRef
    question_type: QuestionType | None
    tag_id: Tag | None


class InvestigationCount(Body):
    asked: int = Field(ge=0, strict=True)
    answered: int = Field(ge=0, strict=True)


class FollowContext(Context):
    section: Topic | None
    current_thread: list[Turn] = Field(min_length=1)
    other_threads: list[Annotated[list[Turn], Field(min_length=1)]]
    investigation_statistics: dict[Tag, InvestigationCount] = Field(default_factory=dict)
    focus: Focus
    avoid_repeating: PreviousGroup

    @model_validator(mode="after")
    def valid_focus(self) -> Self:
        check_refs(self.current_thread + [turn for thread in self.other_threads for turn in thread])
        if not any(
            turn.ref == self.focus.question_ref and note.ref == self.focus.note_ref
            for turn in self.current_thread
            for note in turn.notes
        ):
            raise ValueError("focus note must belong to the target question in the current thread")
        return self


class ReferenceAnswer(Body):
    summary: Annotated[str, text(400)]
    alternatives: list[Annotated[str, text(200)]] = Field(max_length=3)
    limitations: Annotated[str, text(240)]
    source: Literal["model_unverified"]


class Card(Body):
    model_config = ConfigDict(
        json_schema_extra={
            "if": {"properties": {"question_type": {"const": "knowledge"}}},
            "else": {"properties": {"reference_answer": {"type": "null"}}},
        }
    )

    question_type: QuestionType
    tag_id: Tag
    question: QuestionText
    listening_cue: Annotated[str, text(120)]
    reason: Annotated[str, text(240)]
    reference_answer: ReferenceAnswer | None

    @model_validator(mode="after")
    def knowledge_only(self) -> Self:
        if self.reference_answer and self.question_type != QuestionType.KNOWLEDGE:
            raise ValueError("reference answer on non-knowledge question")
        return self


class Basis(Body):
    ref: Literal["jd", "cv"] | QuestionRef | NoteRef
    quote: Quote


class Citation(Body):
    ref: NoteRef
    quote: Quote


class ProfileQuote(Body):
    kind: Literal["jd", "cv"]
    quote: Quote


class PriorQuestion(Body):
    kind: Literal["prior_question"]
    round_number: Number
    question_id: Id
    quote: Quote


class NoteQuote(Body):
    note_id: Id
    question_id: Id
    author: Author
    quote: Quote


class PriorNote(NoteQuote):
    kind: Literal["prior_note"]
    round_number: Number


def unique_sources[T: Body](items: list[T]) -> list[T]:
    unique([item.model_dump_json() for item in items])
    return items


class Starter[Source](Card):
    basis: Annotated[list[Source], AfterValidator(unique_sources)] = Field(
        min_length=1, max_length=3, json_schema_extra={"uniqueItems": True}
    )


class Section[Source](Topic):
    model_config = ConfigDict(
        json_schema_extra={
            "if": {"properties": {"recommended_index": {"const": 2}}},
            "then": {"properties": {"starters": {"minItems": 3}}},
        }
    )

    starters: list[Starter[Source]] = Field(min_length=2, max_length=3)
    recommended_index: int = Field(strict=True, ge=0, le=2)

    @model_validator(mode="after")
    def valid_starters(self) -> Self:
        if self.recommended_index >= len(self.starters):
            raise ValueError("recommendation outside section")
        tags = {self.primary_tag_id, *self.secondary_tag_ids}
        if any(q.tag_id not in tags for q in self.starters):
            raise ValueError("starter outside section tags")
        return self


# Pydantic does not export model validators. Share status rules with JSON Schema consumers.
OUTLINES = {"complete": (4, 6, False), "limited": (1, 3, True), "insufficient": (0, 0, True)}
GROUPS = {"ok": (1, 3, False), "insufficient": (0, 0, True), "exhausted": (0, 0, True)}


def status_schema(field: str, rules: dict[str, tuple[int, int, bool]]) -> dict:
    return {
        "oneOf": [
            {
                "properties": {
                    "status": {"const": status},
                    "reason": {"type": "string" if needs_reason else "null"},
                    field: {"minItems": minimum, "maxItems": maximum},
                }
            }
            for status, (minimum, maximum, needs_reason) in rules.items()
        ]
    }


def check_status(rule: tuple[int, int, bool], count: int, reason: str | None) -> None:
    minimum, maximum, needs_reason = rule
    if not minimum <= count <= maximum or needs_reason != (reason is not None):
        raise ValueError("count or reason disagrees with status")


class Outline[Source](Body):
    model_config = ConfigDict(json_schema_extra=status_schema("sections", OUTLINES))

    status: Literal["complete", "limited", "insufficient"]
    reason: Annotated[str, text(200)] | None
    sections: list[Section[Source]] = Field(max_length=6)

    @model_validator(mode="after")
    def valid_outline(self) -> Self:
        check_status(OUTLINES[self.status], len(self.sections), self.reason)
        unique([q.question.strip() for section in self.sections for q in section.starters])
        return self


class PrepareOutput(Outline[Basis]):
    pass


PreparationSource = ProfileQuote | PriorQuestion | PriorNote


class PrepareResponse(Outline[PreparationSource], Target, Catalog):
    missing_inputs: list[Literal["jd", "cv"]] = Field(max_length=1)


class Suggestion[Source](Card):
    evidence: Annotated[list[Source], AfterValidator(unique_sources)] = Field(
        min_length=1, max_length=3, json_schema_extra={"uniqueItems": True}
    )


class Group[Source](Body):
    model_config = ConfigDict(json_schema_extra=status_schema("suggestions", GROUPS))

    status: Literal["ok", "insufficient", "exhausted"]
    reason: Annotated[str, text(200)] | None
    consider_moving_on: bool = Field(default=False, strict=True)
    suggestions: list[Suggestion[Source]] = Field(max_length=3)

    @model_validator(mode="after")
    def valid_group(self) -> Self:
        check_status(GROUPS[self.status], len(self.suggestions), self.reason)
        return self


class FollowOutput(Group[Citation]):
    pass


class FollowResponse(Group[NoteQuote], FollowTarget, Catalog):
    @model_validator(mode="after")
    def valid_sources(self) -> Self:
        unique([q.question.strip() for q in self.suggestions])
        for q in self.suggestions:
            first = q.evidence[0]
            if first.note_id != self.note_id or first.question_id != self.question_id:
                raise ValueError("first citation must identify the focus")
        return self
