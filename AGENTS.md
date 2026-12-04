# AGENTS.md

MCP gateway + VS Code extension for research papers. Read `README.md` first.

- `server/server.py` is the gateway. It mounts every entry of `server/servers.json` (name, runner `uvx`/`npx`, package, version, optional `gap`, `namespace`, `probe`) and adds the Hugging Face tools. Tool names are `<server name>_<tool>` (a server whose tools already carry its prefix sets `"namespace": ""`).
- `server/servers.json` is generated. Do not edit it by hand: a change there is overwritten by the next regeneration.
- `server/check.py` is the live smoke test: `cd server && uv run check.py` (`--lenient` only warns when an upstream API rate-limits). `server/test_throttle.py` is the offline test of the cache and throttle/retry wiring (`uv run test_throttle.py`); run both after changing `server.py`. Dependencies are declared inline at the top of each script (PEP 723); the gateway is tested with `fastmcp==4.0.5`.
- `extension/` is the VS Code extension (`npm ci && npm run compile && npm run package`; packaging copies `server/` into the VSIX). `src/updater.ts` checks the GitHub releases of this repo once a day.
- Hugging Face papers tools live in `server/server.py` (`hf_*`), not in `servers.json`.
