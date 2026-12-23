"""Project one authorized candidate snapshot into the preparation contract."""

from fastapi import HTTPException

from app.generation.sources import SourceIds
from app.generation.taxonomy import TAGS, VERSION
from app.schemas.generation import Note, PrepareContext, PriorRound, PriorTurn, Uncertainty
from app.storage import store


def snapshot(db, owner, cid, iid, revision, priorities) -> tuple[PrepareContext, SourceIds]:
    profile = store.profile(db, owner, cid, revision)
    current = store.check_path(db, cid, iid)
    jd, cv = (profile[k] if profile[k].strip() else None for k in ("jd", "cv"))
    if current["started_by"] is not None:
        frozen = current["jd_snapshot"]
        jd = frozen if frozen and frozen.strip() else None
    if jd is None and cv is None:
        raise HTTPException(422, "请填写岗位说明或简历，也可以直接手写提问和记录。")

    ids = SourceIds({}, {})
    prior = []
    rows = db.execute(
        """SELECT * FROM round_progress
        WHERE candidate_id=? AND number<? ORDER BY number""",
        (cid, current["number"]),
    )
    for row in rows:
        turns = []
        for q in store.load_interview(db, row).questions:
            if q.answer_status == "unasked":
                continue
            ref = f"q{len(ids.questions) + 1}"
            ids.questions[ref] = q.id
            answers, doubts = [], []
            for n in q.notes:
                if n.kind == "answer":
                    key = f"n{len(ids.notes) + 1}"
                    ids.notes[key] = n.id
                    answers.append(Note(ref=key, author=n.author, text=n.text))
                elif n.kind == "uncertainty":
                    doubts.append(Uncertainty(author=n.author, text=n.text))
            turns.append(
                PriorTurn(
                    ref=ref,
                    question=q.question if q.question.strip() else None,
                    question_author=q.author,
                    notes=answers,
                    uncertainties=doubts,
                )
            )
        if turns:
            prior.append(PriorRound(number=row["number"], author=row["author"], turns=turns))
    return PrepareContext(
        taxonomy_version=VERSION,
        allowed_tag_ids=list(TAGS),
        jd=jd,
        cv=cv,
        priority_tag_ids=priorities,
        prior_rounds=prior,
    ), ids
