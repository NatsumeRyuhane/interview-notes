"""Resolve model-local citations against one pre-authorized, immutable generation snapshot."""

from collections.abc import Sequence
from dataclasses import dataclass

from app.schemas.generation import (
    Basis,
    Citation,
    FollowContext,
    FollowOutput,
    FollowRequest,
    FollowResponse,
    PreparationSource,
    PrepareContext,
    PrepareOutput,
    PrepareRequest,
    PrepareResponse,
    Turn,
)


@dataclass(frozen=True)
class SourceIds:
    """Server-only mappings captured when assigning q1, n1, etc. Never sent to the provider."""

    questions: dict[str, str]
    notes: dict[str, str]


def sources(turns: Sequence[Turn], ids: SourceIds) -> dict[str, tuple[str, dict]]:
    result = {}
    for turn in turns:
        question_id = ids.questions[turn.ref]
        if turn.question:
            result[turn.ref] = (turn.question, {"question_id": question_id})
        for note in turn.notes:
            result[note.ref] = (
                note.text,
                {"question_id": question_id, "note_id": ids.notes[note.ref], "author": note.author},
            )
    return result


def resolve(
    index: dict[str, tuple[str, dict]], citations: Sequence[Basis | Citation]
) -> list[dict]:
    resolved = []
    for citation in citations:
        source = index.get(citation.ref)
        if not source or citation.quote not in source[0]:
            raise ValueError("unsupported citation")
        resolved.append({**source[1], "quote": citation.quote})
    return resolved


def preparation_index(context: PrepareContext, ids: SourceIds):
    index = {}
    missing = []
    for name in ("jd", "cv"):
        value = getattr(context, name)
        if value is None:
            missing.append(name)
        else:
            index[name] = (value, {"kind": name})
    for prior in context.prior_rounds:
        for ref, (value, fields) in sources(prior.turns, ids).items():
            kind = "prior_note" if "note_id" in fields else "prior_question"
            index[ref] = (value, {**fields, "kind": kind, "round_number": prior.number})

    return index, missing


def validate_saved_sources(
    context: PrepareContext, ids: SourceIds, citations: Sequence[PreparationSource]
) -> None:
    # Rebuild attribution from the same eligibility rules as preview. An ID or quote alone
    # cannot establish the correct author, parent question, candidate and round.
    index, _ = preparation_index(context, ids)
    for citation in citations:
        fields = citation.model_dump(exclude={"quote"})
        if not any(fields == origin and citation.quote in text for text, origin in index.values()):
            raise ValueError("unsupported citation")


def prepare_response(
    request: PrepareRequest, context: PrepareContext, output: PrepareOutput, ids: SourceIds
) -> PrepareResponse:
    index, missing = preparation_index(context, ids)
    data = output.model_dump()
    for section, draft in zip(output.sections, data["sections"], strict=True):
        if not {section.primary_tag_id, *section.secondary_tag_ids}.issubset(
            context.allowed_tag_ids
        ):
            raise ValueError("disallowed section tag")
        for starter, card in zip(section.starters, draft["starters"], strict=True):
            card["basis"] = resolve(index, starter.basis)
    return PrepareResponse(
        **request.model_dump(exclude={"priority_tag_ids"}),
        taxonomy_version=context.taxonomy_version,
        missing_inputs=missing,
        **data,
    )


def follow_response(
    request: FollowRequest, context: FollowContext, output: FollowOutput, ids: SourceIds
) -> FollowResponse:
    turns = context.current_thread + [turn for thread in context.other_threads for turn in thread]
    index = sources(turns, ids)
    focus = context.focus.note_ref
    if (
        ids.notes[focus] != request.note_id
        or ids.questions[context.focus.question_ref] != request.question_id
    ):
        raise ValueError("wrong focus snapshot")

    seen = {turn.question.strip() for turn in turns if turn.question}
    seen.update(item.question.strip() for item in request.previous_suggestions)
    accepted = []
    for item in output.suggestions:
        question = item.question.strip()
        if (
            item.tag_id not in context.allowed_tag_ids
            or question in seen
            or item.evidence[0].ref != focus
        ):
            continue
        try:
            evidence = resolve(index, item.evidence)
        except ValueError:
            continue
        seen.add(question)
        accepted.append({**item.model_dump(exclude={"evidence"}), "evidence": evidence})
    if output.status == "ok" and not accepted:
        raise ValueError("no valid suggestions in model output")
    return FollowResponse(
        **request.model_dump(exclude={"previous_suggestions"}),
        taxonomy_version=context.taxonomy_version,
        status=output.status,
        reason=output.reason,
        consider_moving_on=(
            output.consider_moving_on if output.status == "ok" else output.status == "exhausted"
        ),
        suggestions=accepted,
    )
