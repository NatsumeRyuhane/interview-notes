"""Build live dialogue from the requested interview only, independent of preparation."""

import json
from collections import defaultdict

from fastapi import HTTPException

from app.generation.sources import SourceIds
from app.generation.taxonomy import TAGS, VERSION
from app.schemas.generation import (
    Focus,
    FollowContext,
    FollowRequest,
    InvestigationCount,
    Note,
    NoteQuote,
    Topic,
    Turn,
    Uncertainty,
)
from app.storage import store


def snapshot(db, owner, request: FollowRequest) -> tuple[FollowContext, SourceIds]:
    store.verify_revision(db, owner, request.candidate_id, request.revision)
    store.check_path(db, request.candidate_id, request.interview_id)
    target = store.one(
        db,
        """SELECT s.title,s.goal,s.primary_tag_id,s.secondary_tag_ids,s.is_default,t.status,
                  n.kind,n.text,json_extract(q.details,'$.question_type') AS question_type,
                  json_extract(q.details,'$.tag_id') AS tag_id
           FROM sections s JOIN threads t ON t.section_id=s.id
           JOIN questions q ON q.thread_id=t.id JOIN notes n ON n.question_id=q.id
           WHERE s.interview_id=? AND s.id=? AND t.id=? AND q.id=? AND n.id=?""",
        request.interview_id,
        request.section_id,
        request.thread_id,
        request.question_id,
        request.note_id,
    )
    if target["kind"] != "answer" or not target["text"].strip():
        raise HTTPException(422, "请先记下候选人的回答。")
    if target["status"] == "closed":
        raise HTTPException(409, "请先重新打开问题串。")
    section = None
    if not target["is_default"]:
        section = Topic(
            title=target["title"],
            goal=target["goal"],
            primary_tag_id=target["primary_tag_id"],
            secondary_tag_ids=json.loads(target["secondary_tag_ids"]),
        )

    # Never load profile fields, other rounds, unused starters, original drafts or card metadata.
    notes = defaultdict(list)
    for n in db.execute(
        """SELECT n.id,n.question_id,n.author,n.kind,n.text FROM notes n
           JOIN questions q ON q.id=n.question_id
           WHERE q.interview_id=? AND n.kind IN ('answer','uncertainty') ORDER BY n.position""",
        (request.interview_id,),
    ):
        notes[n["question_id"]].append(n)

    ids = SourceIds({}, {})
    threads = defaultdict(list)
    counts = {tag: InvestigationCount(asked=0, answered=0) for tag in TAGS}
    for q in db.execute(
        """SELECT id,thread_id,author,question,asked,json_extract(details,'$.tag_id') AS tag_id
           FROM questions WHERE interview_id=? ORDER BY position""",
        (request.interview_id,),
    ):
        answers, doubts = [], []
        for n in notes[q["id"]]:
            if n["kind"] == "uncertainty":
                doubts.append(Uncertainty(author=n["author"], text=n["text"]))
                continue
            key = f"n{len(ids.notes) + 1}"
            ids.notes[key] = n["id"]
            answers.append(Note(ref=key, author=n["author"], text=n["text"]))
            if n["id"] == request.note_id:
                note_ref = key
        if not q["asked"] and not answers:
            continue
        if q["tag_id"]:
            count = counts[q["tag_id"]]
            count.asked += 1
            count.answered += bool(answers)
        ref = f"q{len(ids.questions) + 1}"
        ids.questions[ref] = q["id"]
        if q["id"] == request.question_id:
            question_ref = ref
        threads[q["thread_id"]].append(
            Turn(
                ref=ref,
                question=q["question"] if q["question"].strip() else None,
                question_author=q["author"],
                notes=answers,
                uncertainties=doubts,
            )
        )

    current = threads.pop(request.thread_id)
    return FollowContext(
        taxonomy_version=VERSION,
        allowed_tag_ids=list(TAGS),
        section=section,
        current_thread=current,
        other_threads=list(threads.values()),
        investigation_statistics=counts,
        focus=Focus(
            question_ref=question_ref,
            note_ref=note_ref,
            question_type=target["question_type"],
            tag_id=target["tag_id"],
        ),
        avoid_repeating=request.previous_suggestions,
    ), ids


def verify_focus(db, owner, cid, iid, qid, nid, revision):
    """Only independent notes may advance while the model or interviewer is thinking."""
    row = store.profile(db, owner, cid)
    if (
        not row["control_revision"] <= revision <= row["revision"]
        or db.execute(
            """SELECT 1 FROM notes n JOIN questions q ON n.question_id=q.id
           WHERE q.interview_id=? AND q.id=? AND n.kind='answer'
           AND n.author=(SELECT author FROM notes WHERE id=? AND question_id=?)
           AND n.note_revision>?""",
            (iid, qid, nid, qid, revision),
        ).fetchone()
    ):
        raise HTTPException(409, "追问依据已变更，请重新核对。")


def validate_evidence(db, interview_id: str, evidence: list[NoteQuote], revision: int) -> None:
    """Recheck only the submitted excerpts under the same lock as the child and receipt."""
    for source in evidence:
        row = db.execute(
            """SELECT n.text,n.note_revision FROM notes n JOIN questions q ON q.id=n.question_id
               WHERE q.interview_id=? AND q.id=? AND n.id=? AND n.author=? AND n.kind='answer'""",
            (interview_id, source.question_id, source.note_id, source.author),
        ).fetchone()
        if row and row["note_revision"] > revision:
            raise HTTPException(409, "引用的笔记已变更，请重新核对。")
        if not row or source.quote not in row["text"]:
            raise HTTPException(422, "请核对本轮回答的引文、归属和记录人。")
