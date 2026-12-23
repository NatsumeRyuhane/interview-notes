"""Resolve the workspace for protected routes without importing a sibling router."""

from typing import Annotated

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.storage import store


def digest(auth: Annotated[HTTPAuthorizationCredentials, Depends(HTTPBearer())]):
    return store.owner_id(auth.credentials)


Credential = Annotated[str, Depends(digest)]


def authenticate(owner: Credential):
    with store.transaction() as db:
        resolved = store.workspace(db, owner)
        if resolved is None:
            raise HTTPException(401, "工作区凭据无效。", headers={"WWW-Authenticate": "Bearer"})
    return resolved


Owner = Annotated[str, Depends(authenticate)]
