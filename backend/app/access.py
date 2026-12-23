"""Optional shared evaluator access. Workspace and invitation credentials still apply."""

import hmac
import os
import time

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import SecretStr

from app.schemas.common import Body

router = APIRouter()
COOKIE = "__Host-iniu-review"
LIFETIME = 4 * 60 * 60


class SignIn(Body):
    password: SecretStr


def password() -> bytes:
    return os.getenv("INIU_REVIEW_PASSWORD", "").encode()


def ticket(expires: int) -> str:
    signature = hmac.digest(password(), f"iniu-review:{expires}".encode(), "sha256")
    return f"{expires}.{signature.hex()}"


@router.get("/api/access")
def status(request: Request) -> dict[str, bool]:
    if not password():
        return {"locked": False}
    value = request.cookies.get(COOKIE, "")
    stamp = value.partition(".")[0]
    valid = (
        len(stamp) == 10
        and stamp.isascii()
        and stamp.isdecimal()
        and int(stamp) > time.time()
        and hmac.compare_digest(value.encode(), ticket(int(stamp)).encode())
    )
    return {"locked": not valid}


@router.post("/api/access")
def unlock(data: SignIn, response: Response) -> dict[str, bool]:
    if not password() or not hmac.compare_digest(
        data.password.get_secret_value().encode(), password()
    ):
        raise HTTPException(403, "共享密码不正确。")
    response.set_cookie(
        COOKIE,
        ticket(int(time.time()) + LIFETIME),
        max_age=LIFETIME,
        httponly=True,
        secure=True,
        samesite="strict",
    )
    return {"locked": False}
