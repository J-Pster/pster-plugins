# youtube

Slash-only YouTube transcript skill (`/youtube-mcp`) powered by the local `@sinco-lab/mcp-youtube-transcript` MCP server.

## Skills

| Skill | Invocation | What it does |
|---|---|---|
| [youtube-mcp](skills/youtube-mcp/SKILL.md) | `/youtube-mcp` (slash-only) | Checks or guides setup of the local `youtube-transcript` MCP server, fetches video metadata and captions, and summarizes or answers questions grounded in the transcript. |

## MCP Prerequisite

This plugin expects a local `youtube-transcript` MCP server backed by `@sinco-lab/mcp-youtube-transcript`. If it is not configured yet, invoking `/youtube-mcp` walks through the full setup (see [setup.md](skills/youtube-mcp/references/setup.md)).
