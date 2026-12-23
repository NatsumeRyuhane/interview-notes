"""Construct model input from authorized snapshots. Suggestions never mutate records."""

from fastapi import APIRouter, HTTPException

from app.api.dependencies import Owner
from app.generation import preparation, provider
from app.generation.follow_up import snapshot, validate_evidence, verify_focus
from app.generation.sources import follow_response, prepare_response
from app.schemas.common import errors
from app.schemas.generation import FollowRequest, FollowResponse, PrepareRequest, PrepareResponse
from app.storage import store

router = APIRouter(
    prefix="/api", tags=["Suggestions"], responses=errors(401, 404, 409, 413, 422, 502, 503)
)


def verify_revision(owner, data):
    # A separate transaction detects edits made while the provider was responding.
    with store.transaction() as db:
        store.verify_revision(db, owner, data.candidate_id, data.revision)


@router.post("/prepare")
def prepare(data: PrepareRequest, owner: Owner) -> PrepareResponse:
    """Preview an outline without changing shared records or moving the live question."""
    with store.transaction() as db:
        context, ids = preparation.snapshot(
            db, owner, data.candidate_id, data.interview_id, data.revision, data.priority_tag_ids
        )
    result = provider.prepare(context)
    verify_revision(owner, data)
    try:
        return prepare_response(data, context, result, ids)
    except ValueError:
        raise HTTPException(502, "提纲依据无法核对，请重试或手动提问。") from None


@router.post("/follow-up")
def follow_up(data: FollowRequest, owner: Owner) -> FollowResponse:
    """Preview a group for a saved answer without changing questions or shared progress."""
    with store.transaction() as db:
        context, ids = snapshot(db, owner, data)
    result = provider.follow_up(context)
    try:
        group = follow_response(data, context, result, ids)
    except ValueError:
        raise HTTPException(502, "没有可核对的追问，请重试或手动提问。") from None
    with store.transaction() as db:
        verify_focus(
            db,
            owner,
            data.candidate_id,
            data.interview_id,
            data.question_id,
            data.note_id,
            data.revision,
        )
        for card in group.suggestions:
            validate_evidence(db, data.interview_id, card.evidence, data.revision)
    return group
