# /// script
# requires-python = ">=3.10"
# dependencies = ["fastmcp==4.0.5", "httpx"]
# ///
"""Offline test of the gateway's cache and throttle/retry wiring. Run: uv run test_throttle.py"""
import asyncio

from fastmcp import FastMCP, Client
from key_value.aio.stores.memory import MemoryStore

import server

server.Throttle.RETRY_SLEEPS = (0, 0)
server.Throttle.GAPS["hf_"] = 0

app = FastMCP("t")
server.install_middleware(app, MemoryStore())
calls = {"flaky": 0, "ok": 0, "bad": 0, "dead": 0}


@app.tool
def hf_flaky() -> str:
    calls["flaky"] += 1
    if calls["flaky"] < 3:
        raise ValueError("HTTP 429 slow down")
    return "recovered"


@app.tool
def hf_ok() -> str:
    calls["ok"] += 1
    return "fine"


@app.tool
def hf_bad() -> str:
    calls["bad"] += 1
    raise ValueError("invalid query")


@app.tool
def hf_dead() -> str:
    calls["dead"] += 1
    raise ValueError("request timed out")


async def main():
    async with Client(app) as c:
        assert (await c.call_tool("hf_flaky", {})).data == "recovered" and calls["flaky"] == 3  # 429 retried until it works

        await c.call_tool("hf_ok", {})
        await c.call_tool("hf_ok", {})
        assert calls["ok"] == 1, calls  # second identical call served from cache

        for _ in range(2):
            try:
                await c.call_tool("hf_bad", {})
            except Exception:
                pass
        assert calls["bad"] == 2, calls  # a non-transient error is not retried and not cached

        for _ in range(2):
            try:
                await c.call_tool("hf_dead", {})
            except Exception:
                pass
        assert calls["dead"] == 6, calls  # 3 attempts per call (1 + 2 retries), and the failure was not cached
    print("throttle ok")


asyncio.run(main())
