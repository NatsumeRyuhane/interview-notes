"""Section, thread and shared live-position operations. Navigation is local to the reader."""

import json
from uuid import uuid4

from fastapi import APIRouter, HTTPException

from app.api import ROUNDS
from app.api.dependencies import Owner
from app.generation import follow_up, preparation
from app.generation.sources import validate_saved_sources
from app.schemas.common import Id, Receipt, errors
from app.schemas.interview import (
    Child,
    FromStarter,
    HandwrittenRoot,
    LiveQuestion,
    NewSection,
    NewStarter,
    Preparation,
    SaveOutline,
    StoredCard,
    ThreadState,
)
from app.storage import store

router = APIRouter(
    prefix="/api" + ROUNDS + "/{interview_id}",
    tags=["Threads"],
    responses=errors(401, 404, 409, 422),
)
SECTION = "/sections/{section_id}"
THREAD = SECTION + "/threads/{thread_id}"


def section(db, iid, sid):
    return store.one(db, "SELECT * FROM sections WHERE interview_id=? AND id=?", iid, sid)


def check_thread(db, iid, sid, tid):
    store.one(
        db, "SELECT 1 FROM threads WHERE interview_id=? AND section_id=? AND id=?", iid, sid, tid
    )


def insert_section(db, iid, sid, position, topic):
    db.execute(
        """INSERT INTO sections
        (id,interview_id,position,title,goal,primary_tag_id,secondary_tag_ids)
        VALUES(?,?,?,?,?,?,?)""",
        (
            sid,
            iid,
            position,
            topic.title,
            topic.goal,
            topic.primary_tag_id,
            json.dumps(topic.secondary_tag_ids),
        ),
    )


def insert_starter(db, sid, starter_id, position, author, question, cue, details, recommended):
    db.execute(
        """INSERT INTO starters
        (id,section_id,position,author,question,cue,details,recommended)
        VALUES(?,?,?,?,?,?,?,?)""",
        (starter_id, sid, position, author, question, cue, details, recommended),
    )


@router.post("/outlines", status_code=201)
def save_outline(candidate_id: Id, interview_id: Id, data: SaveOutline, owner: Owner) -> Receipt:
    """Append selected sections atomically. The receipt identifies the first new section."""

    def insert(db, first_id):
        context, ids = preparation.snapshot(
            db, owner, candidate_id, interview_id, data.revision, []
        )
        try:
            validate_saved_sources(
                context,
                ids,
                [
                    source
                    for section in data.sections
                    for card in section.starters
                    for source in card.basis
                ],
            )
        except ValueError:
            raise HTTPException(422, "请核对提纲引用的材料、轮次和记录人。") from None

        start = store.next_section_position(db, interview_id, data.revision + 1)
        for offset, topic in enumerate(data.sections):
            sid = str(uuid4()) if offset else first_id
            insert_section(db, interview_id, sid, start + offset, topic)
            # Each batch creates fresh sections, so starter order is local to the section.
            for index, card in enumerate(topic.starters):
                details = StoredCard(
                    question_type=card.question_type,
                    tag_id=card.tag_id,
                    reference_answer=card.reference_answer,
                    preparation=Preparation(revision=data.revision, basis=card.basis),
                )
                insert_starter(
                    db,
                    sid,
                    str(uuid4()),
                    index + 1,
                    data.author,
                    card.question,
                    card.listening_cue,
                    details.model_dump_json(),
                    index == topic.recommended_index,
                )

    return store.create(owner, data, "outline", insert, cid=candidate_id, iid=interview_id)


@router.post("/sections", status_code=201)
def create_section(candidate_id: Id, interview_id: Id, data: NewSection, owner: Owner) -> Receipt:
    def insert(db, sid):
        position = store.next_section_position(db, interview_id, data.revision + 1)
        insert_section(db, interview_id, sid, position, data)

    return store.create(owner, data, "section", insert, cid=candidate_id, iid=interview_id)


@router.post(SECTION + "/starters", status_code=201)
def create_starter(
    candidate_id: Id, interview_id: Id, section_id: Id, data: NewStarter, owner: Owner
) -> Receipt:
    def insert(db, starter_id):
        topic = section(db, interview_id, section_id)
        if data.tag_id not in {topic["primary_tag_id"], *json.loads(topic["secondary_tag_ids"])}:
            raise HTTPException(422, "起始题标签不在本板块内。")
        if (
            data.recommended
            and db.execute(
                "SELECT 1 FROM starters WHERE section_id=? AND recommended=1", (section_id,)
            ).fetchone()
        ):
            raise HTTPException(409, "本板块已有推荐题。")
        last = db.execute(
            "SELECT max(position) FROM starters WHERE section_id=?", (section_id,)
        ).fetchone()[0]
        insert_starter(
            db,
            section_id,
            starter_id,
            max(data.revision + 1, (last or 0) + 1),
            data.author,
            data.question,
            data.cue,
            data.details_json(),
            data.recommended,
        )

    return store.create(
        owner, data, ("starter", section_id), insert, cid=candidate_id, iid=interview_id
    )


@router.post(SECTION + "/threads", status_code=201)
def create_thread(
    candidate_id: Id,
    interview_id: Id,
    section_id: Id,
    data: FromStarter | HandwrittenRoot,
    owner: Owner,
) -> Receipt:
    """Create one thread and its root together. The receipt identifies the thread."""

    def insert(db, tid):
        section(db, interview_id, section_id)
        if isinstance(data, FromStarter):
            starter_id = data.starter_id
            card = store.one(
                db, "SELECT * FROM starters WHERE section_id=? AND id=?", section_id, starter_id
            )
            if db.execute("SELECT 1 FROM threads WHERE starter_id=?", (starter_id,)).fetchone():
                raise HTTPException(409, "该起始题已有问题串，请直接返回原串。")
            question, cue, details = card["question"], card["cue"], card["details"]
            origin, asked = "prepared", False
        else:
            starter_id = None
            question, cue, details = data.question, data.cue, data.details_json()
            origin, asked = "handwritten", data.asked
        db.execute(
            """INSERT INTO threads(id,interview_id,section_id,position,starter_id)
                      VALUES (?,?,?,?,?)""",
            (tid, interview_id, section_id, data.revision + 1, starter_id),
        )
        store.append_question(
            db,
            interview_id,
            tid,
            str(uuid4()),
            parent=None,
            position=data.revision + 1,
            author=data.author,
            origin=origin,
            question=question,
            cue=cue,
            asked=asked,
            details=details,
        )

    return store.create(
        owner, data, ("thread", section_id), insert, cid=candidate_id, iid=interview_id
    )


@router.post(THREAD + "/questions", status_code=201)
def append_child(
    candidate_id: Id, interview_id: Id, section_id: Id, thread_id: Id, data: Child, owner: Owner
) -> Receipt:
    def insert(db, qid):
        check_thread(db, interview_id, section_id, thread_id)
        details = data.details_json()
        if source := data.follow_up:
            follow_up.verify_focus(
                db,
                owner,
                candidate_id,
                interview_id,
                data.parent_id,
                source.note_id,
                source.revision,
            )
            follow_up.validate_evidence(db, interview_id, source.evidence, source.revision)
            fields = json.loads(details)
            fields["follow_up"] = source.model_dump(exclude={"reason"})
            fields["debug_reason"] = source.reason
            details = json.dumps(fields, ensure_ascii=False)
        store.append_question(
            db,
            interview_id,
            thread_id,
            qid,
            parent=data.parent_id,
            position=data.revision + 1,
            author=data.author,
            origin=data.origin,
            question=data.question,
            cue=data.cue,
            asked=data.asked,
            details=details,
        )

    return store.create(
        owner, data, ("child", section_id, thread_id), insert, cid=candidate_id, iid=interview_id
    )


@router.put(THREAD)
def set_status(
    candidate_id: Id,
    interview_id: Id,
    section_id: Id,
    thread_id: Id,
    data: ThreadState,
    owner: Owner,
) -> Receipt:
    with store.edit(owner, candidate_id, data.revision, interview_id) as db:
        check_thread(db, interview_id, section_id, thread_id)
        db.execute("UPDATE threads SET status=? WHERE id=?", (data.status, thread_id))
        if data.status == "closed":
            db.execute(
                """UPDATE interviews SET current_question_id=NULL WHERE id=?
                AND current_question_id IN (SELECT id FROM questions WHERE thread_id=?)""",
                (interview_id, thread_id),
            )
    return Receipt(id=thread_id, revision=data.revision + 1)


@router.put("/current-question")
def set_live_question(
    candidate_id: Id, interview_id: Id, data: LiveQuestion, owner: Owner
) -> Receipt:
    """Move the shared pointer explicitly. Never mark the question asked or move any notes."""
    qid = data.current_question_id
    with store.edit(owner, candidate_id, data.revision, interview_id, qid) as db:
        if qid:
            thread = store.one(
                db,
                """SELECT t.status FROM threads t
                JOIN questions q ON t.id=q.thread_id WHERE q.id=?""",
                qid,
            )
            if thread["status"] == "closed":
                raise HTTPException(409, "请先重新打开问题串。")
        db.execute("UPDATE interviews SET current_question_id=? WHERE id=?", (qid, interview_id))
    return Receipt(id=interview_id, revision=data.revision + 1)
