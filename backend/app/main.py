from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from .config import CORS_ORIGINS
from .database import SessionLocal
from .routers import auth, intelligence, network, system, workflow
from .seed import initialise

log = logging.getLogger("muletrace")


@asynccontextmanager
async def lifespan(_: FastAPI):
    with SessionLocal() as db:
        initialise(db)
    yield


app = FastAPI(title="MuleTrace India API", version="1.0.0", lifespan=lifespan,
              description="Decision support for investigators. Scores rank accounts for review; they are not findings of guilt.")
app.add_middleware(GZipMiddleware, minimum_size=2000)
app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS, allow_methods=["*"], allow_headers=["*"], expose_headers=["Content-Disposition"])
for module in (auth, intelligence, network, workflow, system):
    app.include_router(module.router)


@app.exception_handler(RequestValidationError)
async def invalid(_: Request, exc: RequestValidationError):
    first = exc.errors()[0]
    where = " ".join(str(x) for x in first["loc"][1:]).replace("_", " ")
    message = first["msg"].removeprefix("Value error, ")
    return JSONResponse(status_code=422, content=dict(detail=f"{where}: {message}".strip(": ").capitalize()))


@app.exception_handler(Exception)
async def unexpected(request: Request, exc: Exception):
    log.exception("Unhandled error on %s", request.url.path, exc_info=exc)
    return JSONResponse(status_code=500, content=dict(detail="Something went wrong on the server. Try again."))


@app.get("/api/health", tags=["system"])
def health():
    return dict(status="ok")
