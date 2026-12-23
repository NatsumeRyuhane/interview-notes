"""One-use invitations for trusted note takers. Only a digest reaches SQLite."""

import secrets

from fastapi import APIRouter, HTTPException
from pydantic import Field

from app.api import ROUNDS
from app.api.dependencies import Credential, Owner
from app.schemas.common import Author, Body, Id
from app.schemas.interview import Candidate
from app.storage import store

router = APIRouter(prefix="/api", tags=["Panel"])
ROUND = ROUNDS + "/{interview_id}"
INVITES = ROUND + "/invitations"


class Join(Body):
    code: str = Field(pattern="^[a-f0-9]{20}$")
    author: Author


@router.post(INVITES, status_code=201)
def invite(candidate_id: Id, interview_id: Id, owner: Owner):
    code = secrets.token_hex(10)
    with store.transaction(write=True) as db:
        store.profile(db, owner, candidate_id)
        row = store.check_path(db, candidate_id, interview_id)
        if not row["started_by"] or row["completed_by"]:
            raise HTTPException(409, "仅面试进行中可以邀请。")
        db.execute("DELETE FROM panel WHERE expires<=unixepoch()")
        db.execute(
            "INSERT INTO panel VALUES (?,?,NULL,unixepoch()+600)",
            (store.owner_id(code), interview_id),
        )
    return {"code": code}


@router.delete(INVITES)
def revoke(candidate_id: Id, interview_id: Id, owner: Owner):
    with store.transaction(write=True) as db:
        store.profile(db, owner, candidate_id)
        store.check_path(db, candidate_id, interview_id)
        db.execute("DELETE FROM panel WHERE interview_id=?", (interview_id,))
    return {"revoked": True}


def membership(db, digest, *, invitation=False):
    row = db.execute(
        """SELECT p.author,p.interview_id,i.candidate_id,c.owner,c.revision
           FROM panel p JOIN interviews i ON i.id=p.interview_id
           JOIN candidates c ON c.id=i.candidate_id
           WHERE p.digest=? AND p.expires>unixepoch() AND i.started_by IS NOT NULL
           AND i.completed_by IS NULL AND (p.author IS NULL)=?""",
        (digest, invitation),
    ).fetchone()
    if not row:
        raise HTTPException(401, "邀请码或同场访问权限已失效。")
    return row


@router.post("/join")
def join(data: Join):
    digest = store.owner_id(data.code)
    token = secrets.token_hex(32)
    with store.transaction(write=True) as db:
        row = membership(db, digest, invitation=True)
        iid = row["interview_id"]
        if db.execute(
            """SELECT 1 FROM interviewers WHERE owner=:owner AND name=:name
               UNION ALL SELECT 1 FROM panel WHERE interview_id=:iid AND author=:name
               UNION ALL SELECT 1 FROM interviews WHERE id=:iid AND :name IN (author,started_by)
               UNION ALL SELECT 1 FROM questions q LEFT JOIN notes n ON n.question_id=q.id
                 WHERE q.interview_id=:iid AND :name IN (q.author,n.author)""",
            {"owner": row["owner"], "name": data.author, "iid": iid},
        ).fetchone():
            raise HTTPException(409, "本场已有这个署名。")
        db.execute(
            "UPDATE panel SET digest=?,author=?,expires=unixepoch()+14400 WHERE digest=?",
            (store.owner_id(token), data.author, digest),
        )
    return {"token": token, "author": data.author}


@router.get("/panel")
def snapshot(key: Credential) -> Candidate:
    with store.transaction() as db:
        row = membership(db, key)
        profile = store.profile(db, row["owner"], row["candidate_id"])
        interview = store.load_interview(
            db, store.one(db, "SELECT * FROM round_progress WHERE id=?", row["interview_id"])
        )
        # Preparation excerpts can quote other rounds or the original CV.
        interview.jd_snapshot = None
        for section in interview.sections:
            for starter in section.starters:
                starter.preparation = None
        for question in interview.questions:
            question.preparation = None
        return Candidate(
            id=profile["id"],
            label=profile["label"],
            revision=profile["revision"],
            control_revision=profile["control_revision"],
            status="active",
            job_id=None,
            interviews=[interview],
        )


def recorder(db, key, cid, iid):
    """Authorize within the read/write transaction so revocation cannot race a save."""
    owner = store.workspace(db, key)
    if owner is not None:
        return owner, None
    row = membership(db, key)
    if row["candidate_id"] != cid or row["interview_id"] != iid:
        raise HTTPException(404, "记录不存在。")
    return row["owner"], row["author"]


@router.get(ROUND + "/sync")
def sync(candidate_id: Id, interview_id: Id, key: Credential):
    with store.transaction() as db:
        owner, _ = recorder(db, key, candidate_id, interview_id)
        row = store.one(
            db,
            """SELECT revision FROM candidates c JOIN interviews i ON i.candidate_id=c.id
            WHERE c.id=? AND c.owner=? AND i.id=?""",
            candidate_id,
            owner,
            interview_id,
        )
    return {"revision": row["revision"]}
