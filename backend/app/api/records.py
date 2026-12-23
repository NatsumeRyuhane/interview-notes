"""Stateless HTTP API. Writes check either the candidate or an individual note."""

import secrets

from fastapi import APIRouter, HTTPException

from app.api import CANDIDATE, ROUNDS
from app.api.dependencies import Credential, Owner
from app.api.panel import recorder
from app.schemas.common import (
    DirectoryEntry,
    EditJob,
    Id,
    Interviewer,
    Job,
    NewCandidate,
    NewInterviewer,
    NewJob,
    NewNote,
    NewQuestion,
    NoteText,
    Receipt,
    ReplaceProfile,
    ReplaceQuestion,
    SetDisposition,
    SetPhase,
    StartInterview,
    Workspace,
    errors,
)
from app.schemas.interview import Candidate
from app.storage import store

router = APIRouter(prefix="/api", tags=["Records"])
QUESTIONS = ROUNDS + "/{interview_id}/questions"
NOTES = QUESTIONS + "/{question_id}/notes"


@router.post("/workspaces", status_code=201)
def create_workspace() -> Workspace:
    """Issue an individual workspace credential once. Keep it out of logs."""
    token = secrets.token_hex(32)
    with store.transaction(write=True) as db:
        db.execute("INSERT INTO workspaces VALUES (?)", (store.owner_id(token),))
    return Workspace(token=token)


@router.get("/interviewers", responses=errors(401))
def interviewers(owner: Owner) -> list[Interviewer]:
    with store.transaction() as db:
        return [
            Interviewer(**row)
            for row in db.execute(
                "SELECT id,name FROM interviewers WHERE owner=? ORDER BY rowid", (owner,)
            )
        ]


@router.post("/interviewers", status_code=201, responses=errors(401, 409))
def add_interviewer(owner: Owner, data: NewInterviewer) -> Receipt:
    def insert(db, identity):
        if db.execute(
            """SELECT 1 FROM panel p JOIN interviews i ON i.id=p.interview_id
            JOIN candidates c ON c.id=i.candidate_id
            WHERE c.owner=? AND p.author=? AND p.expires>unixepoch() AND i.completed_by IS NULL""",
            (owner, data.name),
        ).fetchone():
            raise HTTPException(409, "同场访客已在使用这个署名。")
        if not db.execute(
            "INSERT INTO interviewers VALUES (?,?,?) ON CONFLICT(owner,name) DO NOTHING",
            (identity, owner, data.name),
        ).rowcount:
            raise HTTPException(409, "工作区已有这个署名。")

    return store.create(owner, data, "interviewer", insert)


@router.get("/jobs", responses=errors(401))
def jobs(owner: Owner) -> list[Job]:
    with store.transaction() as db:
        return [
            Job(**row)
            for row in db.execute(
                "SELECT id,title,jd,revision FROM jobs WHERE owner=? ORDER BY rowid DESC", (owner,)
            )
        ]


@router.post("/jobs", status_code=201, responses=errors(401, 409))
def add_job(owner: Owner, data: NewJob) -> Receipt:
    def insert(db, jid):
        if not db.execute(
            "INSERT INTO jobs(id,owner,title,jd) VALUES (?,?,?,?) ON CONFLICT(owner,title) DO NOTHING",
            (jid, owner, data.title, data.jd),
        ).rowcount:
            raise HTTPException(409, "工作区已有这个岗位。")

    return store.create(owner, data, "job", insert)


@router.put("/jobs/{job_id}", responses=errors(401, 404, 409))
def edit_job(job_id: Id, data: EditJob, owner: Owner) -> Receipt:
    with store.transaction(write=True) as db:
        current = store.one(
            db, "SELECT revision,jd FROM jobs WHERE id=? AND owner=?", job_id, owner
        )
        if current["revision"] != data.revision:
            raise HTTPException(409, "岗位已变更，请重新核对。")
        if current["jd"] == data.jd:
            return Receipt(id=job_id, revision=data.revision)
        db.execute("UPDATE jobs SET jd=?, revision=revision+1 WHERE id=?", (data.jd, job_id))
        # Invalidate pending model responses and stale writes in the same transaction.
        db.execute(
            "UPDATE candidates SET jd=?,revision=revision+1,control_revision=revision+1 WHERE owner=? AND job_id=?",
            (data.jd, owner, job_id),
        )
    return Receipt(id=job_id, revision=data.revision + 1)


def current_jd(db, owner, data, previous_job=None):
    jid = data.job_id or previous_job
    if not jid:
        return data.jd
    jd = store.one(db, "SELECT jd FROM jobs WHERE owner=? AND id=?", owner, jid)["jd"]
    if "jd" in data.model_fields_set and data.jd != jd:
        raise HTTPException(409, "请在岗位库更新岗位说明。")
    return jd


@router.get("/candidates", responses=errors(401))
def list_candidates(owner: Owner) -> list[DirectoryEntry]:
    with store.transaction() as db:
        return [
            DirectoryEntry(**row)
            for row in db.execute(
                """SELECT c.id, c.label, c.revision, c.job_id, c.status,
                          r.id AS interview_id, r.number, r.phase
                   FROM candidates c
                   LEFT JOIN round_progress r ON r.id = (
                       SELECT i.id FROM interviews i WHERE i.candidate_id = c.id
                       ORDER BY i.number DESC LIMIT 1
                   )
                   WHERE c.owner=? ORDER BY c.rowid DESC""",
                (owner,),
            )
        ]


@router.post("/candidates", status_code=201, responses=errors(401, 404, 409))
def create_candidate(data: NewCandidate, owner: Owner) -> Receipt:
    def insert(db, cid):
        db.execute(
            "INSERT INTO candidates(id,owner,label,jd,cv,revision,job_id) VALUES (?,?,?,?,?,1,?)",
            (cid, owner, data.label, current_jd(db, owner, data), data.cv, data.job_id),
        )

    return store.create(owner, data, "candidate", insert)


@router.get(CANDIDATE, responses=errors(401, 404))
def get_candidate(candidate_id: Id, owner: Owner) -> Candidate:
    """Read a consistent snapshot, including stable IDs for all nested records."""
    with store.transaction() as db:
        return store.load_candidate(db, owner, candidate_id)


@router.put(CANDIDATE, responses=errors(401, 404, 409))
def replace_profile(candidate_id: Id, data: ReplaceProfile, owner: Owner) -> Receipt:
    with store.edit(owner, candidate_id, data.revision) as db:
        db.execute(
            "UPDATE candidates SET label=?,jd=?,cv=?,job_id=coalesce(?,job_id) WHERE id=?",
            (
                data.label,
                current_jd(db, owner, data, store.profile(db, owner, candidate_id)["job_id"]),
                data.cv,
                data.job_id,
                candidate_id,
            ),
        )
    return Receipt(id=candidate_id, revision=data.revision + 1)


@router.put(CANDIDATE + "/status", responses=errors(401, 404, 409))
def disposition(candidate_id: Id, data: SetDisposition, owner: Owner) -> Receipt:
    with store.edit(owner, candidate_id, data.revision) as db:
        db.execute("UPDATE candidates SET status=? WHERE id=?", (data.status, candidate_id))
    return Receipt(id=candidate_id, revision=data.revision + 1)


@router.put(ROUNDS + "/{interview_id}/phase", responses=errors(401, 404, 409))
def transition(candidate_id: Id, interview_id: Id, data: SetPhase, owner: Owner) -> Receipt:
    with store.edit(owner, candidate_id, data.revision, interview_id) as db:
        row = store.one(db, "SELECT phase,jd_snapshot FROM round_progress WHERE id=?", interview_id)
        expected = "prepared" if data.phase == "started" else "started"
        if row["phase"] != expected:
            raise HTTPException(409, "请先核对该轮准备和面试状态。")
        store.one(db, "SELECT id FROM interviewers WHERE owner=? AND name=?", owner, data.author)
        if data.phase == "started":
            jd = store.profile(db, owner, candidate_id)["jd"]
            if row["jd_snapshot"] is not None and row["jd_snapshot"] != jd and not data.reviewed_jd:
                raise HTTPException(409, "岗位说明已更新，请先核对已存提纲。")
            db.execute(
                "UPDATE interviews SET started_by=?,jd_snapshot=? WHERE id=?",
                (data.author, jd, interview_id),
            )
        else:
            db.execute(
                "UPDATE interviews SET completed_by=? WHERE id=?", (data.author, interview_id)
            )
    return Receipt(id=interview_id, revision=data.revision + 1)


@router.post(ROUNDS, status_code=201, responses=errors(401, 404, 409))
def create_interview(candidate_id: Id, data: StartInterview, owner: Owner) -> Receipt:
    def insert(db, iid):
        db.execute(
            """INSERT INTO interviews(id,candidate_id,number,author)
            SELECT ?,?,coalesce(max(number),0)+1,? FROM interviews WHERE candidate_id=?""",
            (iid, candidate_id, data.author, candidate_id),
        )

    return store.create(owner, data, "interview", insert, cid=candidate_id)


@router.post(QUESTIONS, status_code=201, responses=errors(401, 404, 409))
def create_question(candidate_id: Id, interview_id: Id, data: NewQuestion, owner: Owner) -> Receipt:
    def insert(db, qid):
        if data.parent_id:
            tid = store.one(db, "SELECT thread_id FROM questions WHERE id=?", data.parent_id)[
                "thread_id"
            ]
        else:
            tid = store.default_thread(db, interview_id, data.revision + 1)
        author = (
            data.author
            or store.one(db, "SELECT author FROM interviews WHERE id=?", interview_id)["author"]
        )
        store.append_question(
            db,
            interview_id,
            tid,
            qid,
            parent=data.parent_id,
            position=data.revision + 1,
            author=author,
            origin="handwritten",
            question=data.question,
            cue=data.cue,
            asked=data.asked,
            details="{}",
        )

    return store.create(
        owner, data, "question", insert, cid=candidate_id, iid=interview_id, qid=data.parent_id
    )


@router.put(QUESTIONS + "/{question_id}", responses=errors(401, 404, 409))
def replace_question(
    candidate_id: Id, interview_id: Id, question_id: Id, data: ReplaceQuestion, owner: Owner
) -> Receipt:
    with store.edit(owner, candidate_id, data.revision, interview_id, question_id) as db:
        db.execute(
            "UPDATE questions SET question=?,cue=?,asked=? WHERE id=?",
            (data.question, data.cue, data.asked, question_id),
        )
    return Receipt(id=question_id, revision=data.revision + 1)


@router.post(NOTES, status_code=201, responses=errors(401, 404, 409))
def create_note(
    candidate_id: Id, interview_id: Id, question_id: Id, data: NewNote, key: Credential
) -> Receipt:
    def insert(db, nid):
        position = store.profile(db, owner, candidate_id)["revision"] + 1
        db.execute(
            """INSERT INTO notes(id,question_id,position,author,original_text,text,kind,note_revision)
            VALUES (?,?,?,?,?,?,?,?)""",
            (nid, question_id, position, data.author, data.text, data.text, data.kind, position),
        )

    with store.transaction(write=True) as db:
        owner, guest = recorder(db, key, candidate_id, interview_id)
        if guest and (data.author != guest or data.kind != "answer" or data.note_revision != 0):
            raise HTTPException(403, "只能保存自己的现场笔记。")
        return store.create(
            owner,
            data,
            "note",
            insert,
            cid=candidate_id,
            iid=interview_id,
            qid=question_id,
            connection=db,
        )


@router.put(NOTES + "/{note_id}", responses=errors(401, 404, 409))
def replace_note(
    candidate_id: Id,
    interview_id: Id,
    question_id: Id,
    note_id: Id,
    data: NoteText,
    key: Credential,
) -> Receipt:
    with store.transaction(write=True) as db:
        owner, guest = recorder(db, key, candidate_id, interview_id)
        current = store.profile(db, owner, candidate_id)["revision"]
        store.check_writable(db, candidate_id, interview_id, question_id)
        note = store.one(
            db, "SELECT * FROM notes WHERE id=? AND question_id=?", note_id, question_id
        )
        if guest and (note["author"] != guest or data.note_revision is None):
            raise HTTPException(403, "只能修改自己的现场笔记。")
        if data.note_revision is None:
            store.verify_revision(db, owner, candidate_id, data.revision)
        elif not (note["note_revision"] == data.note_revision <= data.revision <= current):
            raise HTTPException(409, "这条笔记已更新，请核对。")
        db.execute(
            "UPDATE notes SET text=?,updated_at=CURRENT_TIMESTAMP,note_revision=? WHERE id=?",
            (data.text, current + 1, note_id),
        )
        db.execute("UPDATE candidates SET revision=revision+1 WHERE id=?", (candidate_id,))
    return Receipt(id=note_id, revision=current + 1)
