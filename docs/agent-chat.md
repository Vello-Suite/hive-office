# Talking to an agent (opt-in)

Walk up to an agent in first person and press **E** (or click **Talk** in its detail panel) to
ask it something: what it is doing, why, what comes next. The answer appears typing in a balloon
over the agent's head and in the chat panel.

**Chat is off by default.** Everything else in Agent Office 3D only reads hook events and uses
no AI tokens; chat is the one feature that runs Claude Code (or Codex), so you turn it on yourself.

## Who answers

Not the agent running in your terminal. Each message runs, in the agent's project folder:

```
claude -p --resume <session id> --fork-session --no-session-persistence \
       --tools Read,Grep,Glob --strict-mcp-config --max-turns 4 \
       --output-format stream-json --include-partial-messages --verbose \
       --append-system-prompt "<side-chat rules>"
```

- `--resume <session> --fork-session`: a **copy** of the agent's session answers, with the same
  memory of the work so far. The original session is never touched: nothing you say reaches the
  agent in the terminal, and the copy cannot change what that agent does.
- `--no-session-persistence`: the copy is thrown away; it does not show up in `claude --resume`.
- `--tools Read,Grep,Glob` + `--strict-mcp-config`: **read-only**. No shell, no edits, no MCP
  servers.
- `AGENT_OFFICE_DISABLED=1` is set for the copy, so its own hooks don't add a new character.
- The `claude` executable is started **without a shell**, with arguments as an array and your
  message on stdin — nothing you type is interpolated into a command line.

It uses the Claude Code login already on your machine. **No API key** is read, stored or needed.
Each message costs tokens like any Claude Code prompt (the copy re-reads the session context).

## Turn it on

Add `"chat": true` to `~/.agent-office-3d/config.json` and restart `npm start`:

```json
{
  "version": 1,
  "host": "127.0.0.1",
  "port": 4317,
  "token": "<random>",
  "chat": true
}
```

The service prints `Agent chat: ON` when it starts. Remove the line (or set `false`) to turn it
off again.

## Safety rails

- **Never with `--allow-remote`.** If the service listens beyond loopback, chat stays off no matter
  what the config says.
- **Same-origin only.** The page gets a random per-run chat token from `GET /api/chat`; that route
  answers only same-origin requests (no CORS), and `POST /api/chat/:agent` requires the token,
  JSON and the usual Host/Origin checks. Another website open in your browser cannot use it.
- **Only real Claude Code agents** that the office knows about, with a project folder. Simulated
  agents (`npm run simulate`, demo mode) never start a process — demo mode answers with clearly
  marked scripted text.
- **Limits:** 2,000 characters per message, the last 8 turns of the side chat as context, one
  reply at a time per agent, at most 3 replies at once, 30 messages per minute, 3-minute timeout,
  replies capped at 8,000 characters. Closing the page or the service stops a reply in progress.
- The side chat history lives only in the browser tab (it is not saved anywhere).

## Privacy

With chat off, nothing changes: no prompts, commands or file contents ever reach the office.

With chat on, **your chat messages** go to Claude Code — and from there to Anthropic, exactly like
a prompt you type in a terminal. The office itself still stores nothing and sends nothing
anywhere else. The agent's monitor in "see as the agent" mode keeps the usual rules: tool names,
task titles, file **names** only with `shareFileNames`, never commands or file contents.

## OpenAI Codex agents

Codex agents answer the same way, through a copy of their thread. Each message runs, in the
agent's project folder:

```
codex exec -s read-only --ephemeral --ignore-user-config --skip-git-repo-check \
           -c approval_policy="on-request" -c approvals_reviewer="user" \
           --json fork <session id> -
```

- `fork`: a **copy** of the thread answers; the thread in your terminal or the Codex app is never
  touched. `--ephemeral`: the copy is not saved.
- `-s read-only`: the copy's shell can read files but not write, even when the original thread
  runs with `workspace-write`.
- `--ignore-user-config`: no MCP servers, hooks or project trust from `~/.codex/config.toml`.
- Approval on request, reviewed by you: `codex exec` cannot ask you, so it **rejects** every
  approval request. Writes and calls to the connectors of your ChatGPT account fail closed.
- **Limit:** Codex has no tool allowlist like Claude Code's `--tools`. The account connectors stay
  visible to the copy; what stops them is the approval rejection. Re-check this after a Codex
  upgrade.

It uses the Codex login already on your machine. When the service runs under launchd (macOS),
its PATH has no Homebrew: set `AGENT_OFFICE_CODEX_BIN` (and `AGENT_OFFICE_CLAUDE_BIN`) to the
absolute path of the executable in the service environment.

## Other agents

The chat goes through a small adapter interface (`server/chat/types.ts`, `AgentChatAdapter`);
spawning, timeouts and aborts live in `server/chat/run-cli.ts`. Claude Code and OpenAI Codex are
implemented; Google Antigravity is registered as a *not implemented* stub. See
[ROADMAP.md](../ROADMAP.md).
