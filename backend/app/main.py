from __future__ import annotations

import asyncio
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import admin as admin_api
from app.api import auth as auth_api
from app.api import candidate as candidate_api
from app.api import chat as chat_api
from app.api import config as config_api
from app.api import me as me_api
from app.api import proctor as proctor_api
from app.api import report as report_api
from app.api import reviewer as reviewer_api
from app.api import runs as runs_api
from app.api import sessions as sessions_api
from app.core.config import settings
from app.core.idempotency import IdempotencyMiddleware
from app.core.logging import setup_logging
from app.services import sweeper


@asynccontextmanager
async def lifespan(_: FastAPI):
    setup_logging()
    stop = asyncio.Event()
    run_sweeper = settings.sweeper_interval_seconds > 0 and not os.getenv("VERCEL")
    task = asyncio.create_task(sweeper.run_forever(stop)) if run_sweeper else None
    try:
        yield
    finally:
        stop.set()
        if task is not None:
            try:
                await asyncio.wait_for(task, timeout=10)
            except TimeoutError:
                task.cancel()


app = FastAPI(title="AI-Assisted Coding Assessment API", version="1.0.0", lifespan=lifespan)

app.add_middleware(IdempotencyMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "X-Idempotency-Status"],
)

for router in (
    config_api.router,
    auth_api.router,
    me_api.router,
    sessions_api.router,
    chat_api.router,
    runs_api.router,
    proctor_api.router,
    report_api.router,
    candidate_api.router,
    reviewer_api.router,
    admin_api.router,
):
    app.include_router(router, prefix="/api")


@app.get("/api/health")
async def health() -> dict:
    return {"status": "ok"}
