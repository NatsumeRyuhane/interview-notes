from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app import access
from app.api import generation, panel, records, threads
from app.storage import store


@asynccontextmanager
async def lifespan(app: FastAPI):
    store.initialize()
    yield


app = FastAPI(
    title="面试手记 API",
    version="0.5.0",
    description="Fictional interviews only. Create a workspace once, then send its bearer token. "
    "Candidate mutations return a resource ID and the new candidate revision.",
    docs_url=None,
    redoc_url=None,
    lifespan=lifespan,
)
app.include_router(access.router)
app.include_router(records.router)
app.include_router(panel.router)
app.include_router(threads.router)
app.include_router(generation.router)


@app.middleware("http")
async def no_cache(request: Request, call_next):
    if (
        request.scope["path"] not in ("/api/health", "/api/access")
        and access.status(request)["locked"]
    ):
        response = JSONResponse(status_code=403, content={"detail": "请先输入共享密码。"})
        response.headers["X-INIU-Locked"] = "1"
    else:
        response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(RequestValidationError)
async def invalid_input(request: Request, error: RequestValidationError):
    # Avoid echoing pasted material or credentials in validation errors.
    errors = [{k: item[k] for k in ("loc", "msg", "type")} for item in error.errors()]
    return JSONResponse(status_code=422, content={"detail": errors})


@app.get("/api/health")
def health():
    with store.transaction() as db:
        db.execute("SELECT 1 FROM candidates LIMIT 1")
    return {"status": "ok"}
