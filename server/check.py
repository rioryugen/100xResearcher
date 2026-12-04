"""Smoke test: lists gateway tools and calls one per source. Run: uv run check.py"""
# /// script
# requires-python = ">=3.10"
# dependencies = ["fastmcp==4.0.5", "httpx"]
# ///
import asyncio
import json
import os
import sys
from pathlib import Path

from fastmcp import Client
from fastmcp.client.transports import StdioTransport

SERVERS = json.loads(Path(__file__).with_name("servers.json").read_text(encoding="utf-8"))["servers"]
SERVER = StdioTransport(sys.executable, [str(Path(__file__).with_name("server.py"))], env=dict(os.environ))
LENIENT = "--lenient" in sys.argv  # shared IPs get 429s from arXiv/S2, so call failures only warn; missing tools still fail


async def main():
    async with Client(SERVER) as c:
        names = [t.name for t in await c.list_tools()]
        print(len(names), "tools:", names)
        for prefix in [f"{s['name']}_" for s in SERVERS] + ["hf_"]:
            assert any(n.startswith(prefix) for n in names), f"no tools for {prefix}"
        calls = {"hf": ("hf_search_papers", {"query": "image signal processor", "limit": 1})}
        calls.update({s["name"]: (s["probe"]["tool"], s["probe"]["args"]) for s in SERVERS if "probe" in s})
        failed = []
        for src, (tool, args) in calls.items():
            try:
                await c.call_tool(tool, args)
                print(src, "ok")
            except Exception as e:  # upstream APIs time out / rate-limit; report per source
                failed.append(src)
                print(src, "FAIL:", " ".join(str(e).split())[:150])
        assert not failed or LENIENT, f"failed: {failed}"


if __name__ == "__main__":
    asyncio.run(main())
