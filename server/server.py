# /// script
# requires-python = ">=3.10"
# dependencies = ["fastmcp==4.0.5", "httpx"]
# ///
"""One MCP endpoint for research papers: proxied upstream MCP servers (arXiv, OpenAlex, Semantic Scholar, ...)
plus Hugging Face papers (public API). Run: uv run server.py  (stdio)  or  uv run server.py http  (:8765/mcp)
The upstream servers and their exact versions are listed in servers.json (generated; do not edit by hand).
Set SEMANTIC_SCHOLAR_API_KEY for reliable Semantic Scholar access (free key; unauthenticated gets 429s).
"""
import asyncio
import json
import os
import re
import sys
import time
from pathlib import Path

import httpx
from fastmcp import FastMCP
from fastmcp.exceptions import ToolError
from fastmcp.server import create_proxy
from fastmcp.server.middleware import Middleware
from fastmcp.server.middleware.caching import ResponseCachingMiddleware
from key_value.aio.stores.filetree import FileTreeStore

SERVERS = json.loads(Path(__file__).with_name("servers.json").read_text(encoding="utf-8"))["servers"]
ENV = {**os.environ, "NODE_USE_ENV_PROXY": "1"}  # stdio children otherwise miss the HTTP proxy vars


def launch(s):
    if s["runner"] == "uvx":
        return {"command": "uvx", "args": [f"{s['package']}=={s['version']}"], "env": ENV}
    return {"command": "npx.cmd" if os.name == "nt" else "npx", "args": ["-y", f"{s['package']}@{s['version']}"], "env": ENV}


# tools of server "x" are called x_*; calls to one upstream are spaced `gap` seconds apart (arXiv asks for 3)
GAPS = {f"{s['name']}_": s.get("gap", 1.0) for s in SERVERS} | {"hf_": 0.2}
CACHE_DIR = Path(os.environ.get("RESEARCH_MCP_CACHE", Path.home() / ".100xresearcher" / "cache"))

mcp = FastMCP("research-papers")


class Throttle(Middleware):
    """Serialize calls per upstream with a minimum gap, and back off on 429/timeouts."""
    GAPS = GAPS
    RETRY_SLEEPS = (5, 20)
    TRANSIENT = re.compile(r"429|rate.?limit|timed out|timeout", re.I)

    def __init__(self):
        self.locks, self.last = {}, {}

    async def on_call_tool(self, context, call_next):
        name = context.message.name
        prefix = next((p for p in self.GAPS if name.startswith(p)), None)
        if not prefix:
            return await call_next(context)
        lock = self.locks.setdefault(prefix, asyncio.Lock())
        for sleep in (*self.RETRY_SLEEPS, None):
            async with lock:
                wait = self.last.get(prefix, 0) + self.GAPS[prefix] - time.monotonic()
                if wait > 0:
                    await asyncio.sleep(wait)
                try:
                    result = await call_next(context)
                    # proxied upstreams may report failure inside the result instead of raising
                    text = " ".join(getattr(c, "text", "") for c in result.content)[:500]
                    failed = '"status": "error"' in text and self.TRANSIENT.search(text)
                except Exception as e:
                    result, failed = None, self.TRANSIENT.search(str(e))
                    if sleep is None or not failed:
                        raise
                finally:
                    self.last[prefix] = time.monotonic()
            if not failed:
                return result
            if sleep is None:
                raise ToolError(text)  # raise so the cache never stores a failure
            await asyncio.sleep(sleep)  # outside the lock so other upstreams' calls aren't blocked


def install_middleware(app, store):
    # cache outermost so hits never touch the network; results survive restarts with a persistent store
    app.add_middleware(ResponseCachingMiddleware(cache_storage=store, call_tool_settings={"ttl": 24 * 3600}))
    app.add_middleware(Throttle())


install_middleware(mcp, FileTreeStore(data_directory=CACHE_DIR))
for s in SERVERS:
    # legacy: upstreams predate the new handshake; "namespace": "" keeps tool names that already carry the server's prefix
    mcp.mount(create_proxy({"mcpServers": {s["name"]: launch(s)}}, mode="legacy"), namespace=s.get("namespace", s["name"]) or None)

HF = "https://huggingface.co/api"


@mcp.tool
def hf_search_papers(query: str, limit: int = 10) -> list[dict]:
    """Search Hugging Face papers. Ids are arXiv ids."""
    r = httpx.get(f"{HF}/papers/search", params={"q": query, "limit": limit}, timeout=20)
    r.raise_for_status()
    return [{"id": x["paper"]["id"], "title": x["title"], "summary": x["paper"].get("summary", "")[:500]} for x in r.json()]


@mcp.tool
def hf_daily_papers(limit: int = 10) -> list[dict]:
    """Today's trending Hugging Face papers."""
    r = httpx.get(f"{HF}/daily_papers", params={"limit": limit}, timeout=20)
    r.raise_for_status()
    return [{"id": x["paper"]["id"], "title": x["title"], "upvotes": x["paper"].get("upvotes")} for x in r.json()]


@mcp.tool
def hf_paper(arxiv_id: str) -> dict:
    """Hugging Face metadata for one paper by arXiv id."""
    r = httpx.get(f"{HF}/papers/{arxiv_id}", timeout=20)
    r.raise_for_status()
    return r.json()


if __name__ == "__main__":
    if sys.argv[1:] == ["http"]:
        mcp.run(transport="http", host="127.0.0.1", port=8765)
    else:
        mcp.run()
