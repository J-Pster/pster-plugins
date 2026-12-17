# Setting Up the `youtube-transcript` MCP Server

Configure `@sinco-lab/mcp-youtube-transcript` locally so agents can extract YouTube captions in ~1 second with zero API keys.

## Table of Contents

- [1. Install Globally (Recommended)](#1-install-globally-recommended)
- [2. Why `NODE_OPTIONS=--dns-result-order=ipv4first` Matters](#2-why-node_options--dns-result-orderipv4first-matters)
- [3. Harness Configuration](#3-harness-configuration)
- [4. End-to-End Smoke Test](#4-end-to-end-smoke-test)
- [5. Troubleshooting](#5-troubleshooting)

## 1. Install Globally (Recommended)

Prefer a global install over `npx -y` for MCP stdio stability:
- Starts in milliseconds with no package-registry check on every session.
- Avoids wrapper shims (such as `vp`/`npx` spinners) printing control characters to `stdout` and corrupting JSON-RPC framing.

```bash
npm install -g @sinco-lab/mcp-youtube-transcript
```

Resolve the exact `node` and binary paths so GUI/daemon harnesses that launch with a minimal `PATH` can spawn the server reliably:

```bash
which node
which mcp-youtube-transcript
```

## 2. Why `NODE_OPTIONS=--dns-result-order=ipv4first` Matters

On networks with broken or throttled IPv6 routing, Node's default DNS resolution can hang or fail against YouTube's InnerTube transcript endpoint (`Fetch failed, retrying...` -> `InnerTube: fetch failed`). Setting `NODE_OPTIONS=--dns-result-order=ipv4first` forces IPv4 first and eliminates those timeouts.

## 3. Harness Configuration

Replace `<node-path>` and `<bin-path>` with the outputs from Step 1.

### Harpia

Use the `harpia_mcp_server_update` tool (never edit `settings.json` directly):

```json
{
  "name": "youtube-transcript",
  "server": {
    "enabled": true,
    "command": "<node-path>",
    "args": ["<bin-path>"],
    "env": {
      "NODE_OPTIONS": "--dns-result-order=ipv4first"
    }
  }
}
```

New MCP servers registered in Harpia bind automatically on **new threads**.

### Claude Code / Cursor / Standard `mcpServers` JSON

Add to `.mcp.json`, `~/.claude.json`, or your client's MCP settings:

```json
{
  "mcpServers": {
    "youtube-transcript": {
      "command": "<node-path>",
      "args": ["<bin-path>"],
      "env": {
        "NODE_OPTIONS": "--dns-result-order=ipv4first"
      }
    }
  }
}
```

If a global install is not possible, fallback to `npx` (using Node's own `npx`, not a spinner-printing shim):

```json
{
  "mcpServers": {
    "youtube-transcript": {
      "command": "npx",
      "args": ["-y", "@sinco-lab/mcp-youtube-transcript"],
      "env": {
        "NODE_OPTIONS": "--dns-result-order=ipv4first"
      }
    }
  }
}
```

## 4. End-to-End Smoke Test

Verify clean JSON-RPC initialization and live transcript extraction before finishing setup:

```bash
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"smoke","version":"1.0"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_video_info","arguments":{"url":"https://www.youtube.com/watch?v=dQw4w9WgXcQ"}}}' \
| NODE_OPTIONS="--dns-result-order=ipv4first" timeout 15 "<node-path>" "<bin-path>"
```

Expected: two valid JSON-RPC responses (`id: 1` with `serverInfo.name: "mcp-youtube-transcript"` and `id: 2` with `videoId` + `availableLanguages`), with no stray spinner characters on `stdout`.

## 5. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `InnerTube: fetch failed` / repeated retries | IPv6 timeout to YouTube | Add `NODE_OPTIONS=--dns-result-order=ipv4first` to `env`. |
| MCP client fails to parse server output | `npx` shim wrote spinner/banner to `stdout` | Install globally and invoke `<node-path> <bin-path>` directly. |
| `ENOENT` on server startup | Harness daemon lacks nvm/fnm in `PATH` | Use absolute `<node-path>` and `<bin-path>` from `which`. |
| Tool not bound right after adding in Harpia | Existing thread snapshots MCP bindings at start | Start a new thread; verify with the smoke test in the meantime. |
| Empty captions on a specific video | Video has captions disabled | No caption track exists; inform the user and suggest audio transcription. |
