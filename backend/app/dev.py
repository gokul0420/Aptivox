"""Local development entry point: `python -m app.dev`.

On Windows, psycopg's async driver needs the selector event loop, which must be set before uvicorn starts.
"""

import asyncio
import sys

import uvicorn

if __name__ == "__main__":
    if sys.platform == "win32":
        # uvicorn>=0.36 forces ProactorEventLoop under loop="asyncio" on Windows,
        # which breaks psycopg's async driver; run Server.serve() on SelectorEventLoop.
        server = uvicorn.Server(uvicorn.Config("app.main:app", host="127.0.0.1", port=8000, reload=False))
        asyncio.run(server.serve(), loop_factory=asyncio.SelectorEventLoop)
    else:
        uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=False, loop="asyncio")
