# 100xResearcher

Research-paper MCP gateway for VS Code chat and any MCP client: **arXiv**, **OpenAlex**, **Semantic Scholar** and **Hugging Face papers** behind one endpoint, with a 24 h disk cache, per-source throttling and 429/timeout retries.

## Layout

```
server/server.py      FastMCP gateway: mounts the upstream MCP servers listed in servers.json, plus Hugging Face papers tools
server/servers.json   upstream servers and exact versions (generated, do not edit by hand)
server/check.py       live smoke test: uv run check.py [--lenient]
server/test_throttle.py  offline test of the cache and throttle/retry wiring: uv run test_throttle.py
extension/            VS Code extension: registers the gateway as an MCP server, bundles server/, checks the releases of this repo for updates
```

## Use

- **VS Code:** install the `.vsix` from the latest release (*Extensions → … → Install from VSIX*). The gateway shows up as the MCP server `100xResearcher`. Needs `uv` and Node 24+ (`npx`) on PATH.
- **Any MCP client:** `uv run --script server/server.py` (stdio) or `uv run --script server/server.py http` (`127.0.0.1:8765/mcp`).
- **Status bar:** the `100x` item (right side) shows the version; click it for the menu: check or install updates, MCP servers, auto-update mode, clear the result cache, releases. It turns yellow with a download icon when a newer release exists.
- **Updates:** *100xResearcher: Check for Updates*, or automatic once a day (`researcher100x.autoUpdate`: prompt, auto, off).

## Tools

Tool names start with the server they come from: `arxiv_*`, `openalex_*`, `s2_*`, `hf_*` (Hugging Face: `hf_search_papers`, `hf_daily_papers`, `hf_paper`).

## Rate limits

Results are cached in `~/.100xresearcher/cache` (override with `RESEARCH_MCP_CACHE`). Set `SEMANTIC_SCHOLAR_API_KEY` (free key) for reliable Semantic Scholar access. arXiv rate-limits shared IPs; the throttle spaces calls 3 s apart and retries once or twice before failing.
