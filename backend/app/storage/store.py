"""Per-operation SQLite transactions. Never hold one while waiting for a model."""

import hashlib
import json
import sqlite3
from collections import defaultdict
from contextlib import closing, contextmanager, nullcontext
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException

from app.schemas.common import Receipt
from app.schemas.interview import Candidate, Interview, Question, Section, Starter, Thread

DATABASE = Path("data/runtime/interview-api.sqlite3")

SCHEMA = """
CREATE TABLE workspaces (owner TEXT PRIMARY KEY);
CREATE TABLE candidates (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES workspaces(owner),
    label TEXT NOT NULL, jd TEXT NOT NULL, cv TEXT NOT NULL, revision INTEGER NOT NULL
);
CREATE INDEX candidate_owner ON candidates(owner);
CREATE TABLE interviews (
    id TEXT PRIMARY KEY, candidate_id TEXT NOT NULL REFERENCES candidates(id),
    number INTEGER NOT NULL, author TEXT NOT NULL,
    current_question_id TEXT, UNIQUE(candidate_id,number),
    FOREIGN KEY(id,current_question_id) REFERENCES questions(interview_id,id)
);
CREATE TABLE sections (
    id TEXT PRIMARY KEY, interview_id TEXT NOT NULL REFERENCES interviews(id),
    position INTEGER NOT NULL, title TEXT NOT NULL, goal TEXT NOT NULL, primary_tag_id TEXT,
    secondary_tag_ids TEXT NOT NULL, is_default INTEGER NOT NULL DEFAULT 0,
    UNIQUE(interview_id,id), UNIQUE(interview_id,position)
);
CREATE UNIQUE INDEX default_section ON sections(interview_id) WHERE is_default=1;
CREATE TABLE starters (
    id TEXT PRIMARY KEY, section_id TEXT NOT NULL REFERENCES sections(id),
    position INTEGER NOT NULL, author TEXT NOT NULL, question TEXT NOT NULL, cue TEXT NOT NULL,
    details TEXT NOT NULL, recommended INTEGER NOT NULL,
    UNIQUE(section_id,id), UNIQUE(section_id,position)
);
CREATE UNIQUE INDEX recommendation ON starters(section_id) WHERE recommended=1;
CREATE TABLE threads (
    id TEXT PRIMARY KEY, interview_id TEXT NOT NULL, section_id TEXT NOT NULL,
    position INTEGER NOT NULL, starter_id TEXT UNIQUE,
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
    UNIQUE(interview_id,id), UNIQUE(section_id,position),
    FOREIGN KEY(interview_id,section_id) REFERENCES sections(interview_id,id),
    FOREIGN KEY(section_id,starter_id) REFERENCES starters(section_id,id)
);
CREATE TABLE questions (
    id TEXT PRIMARY KEY, interview_id TEXT NOT NULL, thread_id TEXT NOT NULL,
    parent_id TEXT, position INTEGER NOT NULL, author TEXT NOT NULL, origin TEXT NOT NULL,
    question TEXT NOT NULL, cue TEXT NOT NULL, asked INTEGER NOT NULL, details TEXT NOT NULL,
    UNIQUE(interview_id,id), UNIQUE(thread_id,id), UNIQUE(interview_id,position),
    FOREIGN KEY(interview_id,thread_id) REFERENCES threads(interview_id,id),
    FOREIGN KEY(thread_id,parent_id) REFERENCES questions(thread_id,id)
);
CREATE UNIQUE INDEX thread_root ON questions(thread_id) WHERE parent_id IS NULL;
CREATE TABLE notes (
    id TEXT PRIMARY KEY, question_id TEXT NOT NULL REFERENCES questions(id),
    position INTEGER NOT NULL, author TEXT NOT NULL, original_text TEXT NOT NULL, text TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'answer' CHECK(kind IN ('answer','uncertainty','impression')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(question_id,position)
);
CREATE TABLE receipts (
    owner TEXT NOT NULL REFERENCES workspaces(owner), operation_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL, resource_id TEXT NOT NULL, revision INTEGER NOT NULL,
    PRIMARY KEY(owner,operation_id)
);
"""


# A single migration path for both new databases and existing v2 workspaces.
DIRECTORY = """
CREATE TABLE interviewers (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES workspaces(owner),
    name TEXT NOT NULL, UNIQUE(owner,name)
);
CREATE TABLE jobs (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES workspaces(owner),
    title TEXT NOT NULL, jd TEXT NOT NULL, UNIQUE(owner,title)
);
ALTER TABLE candidates ADD COLUMN job_id TEXT REFERENCES jobs(id);
ALTER TABLE candidates ADD COLUMN status TEXT NOT NULL DEFAULT 'active'
    CHECK(status IN ('active','hired','rejected'));
ALTER TABLE interviews ADD COLUMN started_by TEXT;
ALTER TABLE interviews ADD COLUMN completed_by TEXT;
CREATE VIEW round_progress AS
    SELECT i.*, CASE
        WHEN completed_by IS NOT NULL THEN 'completed'
        WHEN started_by IS NOT NULL THEN 'started'
        WHEN EXISTS (SELECT 1 FROM sections s JOIN starters a ON a.section_id=s.id
                     WHERE s.interview_id=i.id)
          OR EXISTS (SELECT 1 FROM questions q WHERE q.interview_id=i.id AND trim(q.question)<>'')
          THEN 'prepared'
        ELSE 'draft' END AS phase
    FROM interviews i;
"""


SHARED_JOBS = """
ALTER TABLE jobs ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE interviews ADD COLUMN jd_snapshot TEXT;
UPDATE interviews SET jd_snapshot=(SELECT jd FROM candidates WHERE id=interviews.candidate_id)
WHERE id IN (SELECT id FROM round_progress WHERE phase<>'draft');
UPDATE candidates AS c SET jd=j.jd, revision=c.revision+1
FROM jobs AS j WHERE c.owner=j.owner AND c.job_id=j.id AND c.jd<>j.jd;
"""


# Reserved owner for the single-organization demo. No bearer digest can
# equal this string. Never map guest invitations or unknown keys into it.
TEAM = "demo-team"


def workspace(db, key):
    if not db.execute("SELECT 1 FROM workspaces WHERE owner=?", (key,)).fetchone():
        return None
    return TEAM if db.execute("SELECT 1 FROM workspaces WHERE owner=?", (TEAM,)).fetchone() else key


def owner_id(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


@contextmanager
def transaction(write=False):
    with closing(sqlite3.connect(DATABASE)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        yield db


def initialize():
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    with transaction(write=True) as db:
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if version == 7:
            return
        if version not in (0, 2, 3, 4, 5, 6):
            raise RuntimeError(
                "Unsupported database version. Preserve the old file and use a fresh database."
            )
        schema = (
            (SCHEMA if version == 0 else "")
            + (DIRECTORY if version < 3 else "")
            + (SHARED_JOBS if version < 4 else "")
        )
        for statement in schema.split(";"):
            if statement.strip():
                db.execute(statement)
        if version < 5:
            db.execute("ALTER TABLE notes ADD COLUMN note_revision INTEGER NOT NULL DEFAULT 1")
            db.execute("""UPDATE notes SET note_revision=(
                SELECT c.revision FROM candidates c JOIN interviews i ON i.candidate_id=c.id
                JOIN questions q ON q.interview_id=i.id WHERE q.id=notes.question_id)""")
        if version < 6:
            db.execute("""CREATE TABLE panel (
            digest TEXT PRIMARY KEY, interview_id TEXT NOT NULL REFERENCES interviews(id),
            author TEXT, expires INTEGER NOT NULL, UNIQUE(interview_id,author))""")
        db.execute("ALTER TABLE candidates ADD COLUMN control_revision INTEGER NOT NULL DEFAULT 1")
        db.execute("UPDATE candidates SET control_revision=revision")
        db.execute("PRAGMA user_version=7")


def one(db, sql, *args):
    row = db.execute(sql, args).fetchone()
    if row is None:
        raise HTTPException(404, "记录不存在。")
    return row


def profile(db, owner, cid, revision=None):
    row = one(
        db,
        "SELECT id,label,jd,cv,revision,control_revision,job_id,status FROM candidates WHERE owner=? AND id=?",
        owner,
        cid,
    )
    if revision is not None and row["revision"] != revision:
        raise HTTPException(409, "记录已变更，请重新读取后核对。")
    return row


def check_path(db, cid, iid, qid=None):
    interview = one(
        db,
        "SELECT id,number,author,current_question_id,started_by,completed_by,jd_snapshot FROM interviews WHERE candidate_id=? AND id=?",
        cid,
        iid,
    )
    if qid is not None:
        one(db, "SELECT 1 FROM questions WHERE interview_id=? AND id=?", iid, qid)
    return interview


def check_writable(db, cid, iid, qid):
    if check_path(db, cid, iid, qid)["completed_by"] is not None:
        raise HTTPException(409, "该轮面试已结束。")


def capture_jd(db, cid, iid):
    # An empty, editable question can also become a prepared question on PUT.
    db.execute(
        """UPDATE interviews SET jd_snapshot=(SELECT jd FROM candidates WHERE id=?)
           WHERE id=? AND jd_snapshot IS NULL AND
           EXISTS(SELECT 1 FROM round_progress WHERE id=? AND phase='prepared')""",
        (cid, iid, iid),
    )


@contextmanager
def edit(owner, cid, revision, iid=None, qid=None):
    with transaction(write=True) as db:
        verify_revision(db, owner, cid, revision)
        if iid is not None:
            check_writable(db, cid, iid, qid)
        yield db
        if iid is not None:
            capture_jd(db, cid, iid)
        db.execute(
            "UPDATE candidates SET revision=revision+1,control_revision=revision+1 WHERE id=?",
            (cid,),
        )


def load_candidate(db, owner, cid):
    row = profile(db, owner, cid)
    rounds = db.execute(
        "SELECT * FROM round_progress WHERE candidate_id=? ORDER BY number",
        (cid,),
    )
    return Candidate(**row, interviews=[load_interview(db, r) for r in rounds])


def verify_revision(db, owner, cid, revision):
    row = one(db, "SELECT revision FROM candidates WHERE owner=? AND id=?", owner, cid)
    if row["revision"] != revision:
        raise HTTPException(409, "记录已变更，请重新读取后核对。")


def next_section_position(db, iid, revision_position):
    # A saved outline can consume multiple positions in one revision.
    last = db.execute("SELECT max(position) FROM sections WHERE interview_id=?", (iid,)).fetchone()[
        0
    ]
    return max(revision_position, (last or 0) + 1)


def default_thread(db, iid, position):
    section = db.execute(
        "SELECT id FROM sections WHERE interview_id=? AND is_default=1", (iid,)
    ).fetchone()
    sid = section["id"] if section else str(uuid4())
    if not section:
        db.execute(
            """INSERT INTO sections(id,interview_id,position,title,goal,secondary_tag_ids,is_default)
               VALUES (?,?,?,'自由记录','','[]',1)""",
            (sid, iid, next_section_position(db, iid, position)),
        )
    tid = str(uuid4())
    db.execute(
        "INSERT INTO threads(id,interview_id,section_id,position) VALUES (?,?,?,?)",
        (tid, iid, sid, position),
    )
    return tid


def append_question(
    db, iid, tid, qid, *, parent, position, author, origin, question, cue, asked, details
):
    if parent is not None:
        one(db, "SELECT 1 FROM questions WHERE thread_id=? AND id=?", tid, parent)
    if (
        one(db, "SELECT status FROM threads WHERE id=? AND interview_id=?", tid, iid)["status"]
        == "closed"
    ):
        raise HTTPException(409, "请先重新打开问题串。")
    db.execute(
        """INSERT INTO questions
        (id,interview_id,thread_id,parent_id,position,author,origin,question,cue,asked,details)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
        (qid, iid, tid, parent, position, author, origin, question, cue, asked, details),
    )


def load_interview(db, row):
    # Use the write revision for question order. It is monotonic across threads even after
    # resuming an earlier example. Build both views from the same question objects.
    iid = row["id"]
    sections = {}
    for data in db.execute("SELECT * FROM sections WHERE interview_id=? ORDER BY position", (iid,)):
        sections[data["id"]] = Section(
            **{**data, "secondary_tag_ids": json.loads(data["secondary_tag_ids"])}
        )
    for data in db.execute(
        """SELECT a.* FROM starters a JOIN sections s ON s.id=a.section_id
           WHERE s.interview_id=? ORDER BY a.position""",
        (iid,),
    ):
        fields = dict(data)
        section = sections[fields.pop("section_id")]
        fields.update(json.loads(fields.pop("details")))
        section.starters.append(Starter(**fields))
    threads = {}
    for data in db.execute("SELECT * FROM threads WHERE interview_id=? ORDER BY position", (iid,)):
        thread = Thread(**data)
        threads[thread.id] = thread
        sections[data["section_id"]].threads.append(thread)
    notes = defaultdict(list)
    for note in db.execute(
        """SELECT n.* FROM notes n JOIN questions q ON q.id=n.question_id
           WHERE q.interview_id=? ORDER BY n.position""",
        (iid,),
    ):
        notes[note["question_id"]].append(dict(note))
    questions = []
    for data in db.execute(
        "SELECT * FROM questions WHERE interview_id=? ORDER BY position", (iid,)
    ):
        fields = dict(data)
        del fields["interview_id"]
        fields.update(json.loads(fields.pop("details")))
        # The adoption rationale is for local debugging only, including during handoff.
        fields.pop("debug_reason", None)
        q = Question(**fields, notes=notes[data["id"]])
        threads[q.thread_id].questions.append(q)
        questions.append(q)
    return Interview(**row, sections=list(sections.values()), questions=questions)


def create(owner, data, target, insert, *, cid=None, iid=None, qid=None, connection=None):
    """Execute insert(db, resource_id) once, under the same lock as its receipt.

    The workspace scopes the operation ID. Fingerprint every path ID and the validated
    payload (including the original revision) so a retry cannot target another record.
    """
    with nullcontext(connection) if connection is not None else transaction(write=True) as db:
        if cid is not None:
            one(db, "SELECT 1 FROM candidates WHERE id=? AND owner=?", cid, owner)
        if data.operation_id:
            request = [target, cid, iid, qid, data.model_dump(mode="json")]
            fingerprint = hashlib.sha256(json.dumps(request, sort_keys=True).encode()).hexdigest()
            previous = db.execute(
                "SELECT * FROM receipts WHERE owner=? AND operation_id=?",
                (owner, data.operation_id),
            ).fetchone()
            if previous:
                if previous["fingerprint"] != fingerprint:
                    raise HTTPException(409, "操作编号已用于其他请求。")
                return Receipt(id=previous["resource_id"], revision=previous["revision"])

        revision = 1
        if cid is not None:
            current = profile(db, owner, cid)["revision"]
            if target == "note" and data.note_revision == 0:
                # Creation checks this recorder's slot. A deliberate "save both"
                # starts from a snapshot that already contains the other note.
                if (
                    data.revision > current
                    or db.execute(
                        """SELECT 1 FROM notes WHERE question_id=? AND author=? AND kind=?
                       AND note_revision>?""",
                        (qid, data.author, data.kind, data.revision),
                    ).fetchone()
                ):
                    raise HTTPException(409, "该署名的笔记已更新，请核对。")
            else:
                verify_revision(db, owner, cid, data.revision)
            if iid is not None:
                check_writable(db, cid, iid, qid)
            revision = current + 1
        resource_id = str(uuid4())
        insert(db, resource_id)
        if iid is not None:
            capture_jd(db, cid, iid)
        if cid is not None:
            if target == "note":
                db.execute("UPDATE candidates SET revision=? WHERE id=?", (revision, cid))
            else:
                db.execute(
                    "UPDATE candidates SET revision=?,control_revision=? WHERE id=?",
                    (revision, revision, cid),
                )
        if data.operation_id:
            db.execute(
                "INSERT INTO receipts VALUES (?,?,?,?,?)",
                (owner, data.operation_id, fingerprint, resource_id, revision),
            )
        return Receipt(id=resource_id, revision=revision)
