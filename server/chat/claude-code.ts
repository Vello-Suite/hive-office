/**
 * Claude Code chat adapter.
 *
 * Each message runs, in the agent's project folder:
 *
 *   claude -p --resume <session_id> --fork-session --no-session-persistence
 *          --tools Read,Grep,Glob --strict-mcp-config --max-turns 4
 *          --output-format stream-json --include-partial-messages --verbose
 *          --append-system-prompt <side-chat rules>
 *
 * with the message on stdin. Why this shape:
 *  - --resume + --fork-session: a copy of the agent's session answers, with its full memory;
 *    the session running in the terminal is never touched.
 *  - --no-session-persistence: the copy is not saved (no extra sessions in `claude --resume`).
 *  - --tools Read,Grep,Glob + --strict-mcp-config: read-only, no shell, no edits, no MCP servers.
 *  - AGENT_OFFICE_DISABLED=1: the copy's own hooks don't show up as a new character.
 *  - spawn without a shell, arguments as an array, message via stdin: nothing is interpolated
 *    into a command line. Uses the Claude Code login already on this machine (no API key).
 */
import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ChatStreamEvent } from '../../shared/chat.ts';
import type { AgentChatAdapter, ChatRequest } from './types.ts';

export const CHAT_TIMEOUT_MS = 180_000;
/** Never starts with "-": it is passed as the value of --resume and must not read as a flag. */
const SESSION_ID = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/;
const MAX_REPLY_CHARS = 8000;

export type SpawnFn = (cmd: string, args: string[], opts: SpawnOptionsWithoutStdio) => ChildProcessWithoutNullStreams;

export interface ClaudeChatOptions {
  spawnFn?: SpawnFn;
  /** Absolute path of the claude executable; resolved from PATH when omitted. */
  resolveBin?: () => string | null;
  timeoutMs?: number;
}

export function systemPrompt(locale: 'en' | 'pt-BR'): string {
  const lang = locale === 'pt-BR' ? 'Brazilian Portuguese' : 'English';
  return [
    'You are answering a side chat opened from Agent Office 3D, a 3D view of the user\'s coding agents.',
    'This is a temporary copy of your session: you remember the work so far, but nothing said or done here reaches your main session.',
    'You can only read (Read, Grep, Glob). Do not try to edit files or run commands.',
    `Answer conversationally and briefly (at most about 120 words), in ${lang} unless the user writes in another language.`,
  ].join(' ');
}

export function buildPrompt(req: Pick<ChatRequest, 'message' | 'history'>): string {
  const lines: string[] = [];
  if (req.history.length) {
    lines.push('Earlier in this side chat:');
    for (const t of req.history) lines.push(`${t.role === 'user' ? 'User' : 'You'}: ${t.text}`);
    lines.push('');
  }
  lines.push('The user says:');
  lines.push(req.message);
  return lines.join('\n');
}

export function claudeArgs(sessionId: string, locale: 'en' | 'pt-BR'): string[] {
  return [
    '-p',
    '--resume',
    sessionId,
    '--fork-session',
    '--no-session-persistence',
    '--tools',
    'Read,Grep,Glob',
    '--strict-mcp-config',
    '--max-turns',
    '4',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--append-system-prompt',
    systemPrompt(locale),
  ];
}

/**
 * Find the real claude executable without going through a shell. On Windows the npm shim is
 * a .cmd (which needs cmd.exe), so prefer claude.exe on PATH or the binary behind the shim.
 */
export function findClaudeBinary(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  const override = env.AGENT_OFFICE_CLAUDE_BIN;
  if (override && path.isAbsolute(override) && isFile(override)) return override;
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  const win = platform === 'win32';
  for (const dir of dirs) {
    if (win) {
      const exe = path.join(dir, 'claude.exe');
      if (isFile(exe)) return exe;
      const shim = path.join(dir, 'claude.cmd');
      if (isFile(shim)) {
        const behind = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
        if (isFile(behind)) return behind;
      }
    } else {
      const bin = path.join(dir, 'claude');
      if (isFile(bin)) return bin;
    }
  }
  if (win && env.USERPROFILE) {
    const native = path.join(env.USERPROFILE, '.local', 'bin', 'claude.exe');
    if (isFile(native)) return native;
  }
  return null;
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function createClaudeCodeChat(opts: ClaudeChatOptions = {}): AgentChatAdapter {
  const spawnFn: SpawnFn = opts.spawnFn ?? ((cmd, args, o) => spawn(cmd, args, o));
  const resolveBin = opts.resolveBin ?? (() => findClaudeBinary());
  const timeoutMs = opts.timeoutMs ?? CHAT_TIMEOUT_MS;

  return {
    id: 'claude-code',
    displayName: 'Claude Code',
    implemented: true,
    send(req, emit, signal) {
      return new Promise<void>((resolve) => {
        let finished = false;
        const finish = (e?: ChatStreamEvent) => {
          if (finished) return;
          finished = true;
          if (e) emit(e);
          resolve();
        };
        const { agent } = req;
        if (!SESSION_ID.test(agent.sessionId)) return finish({ type: 'error', code: 'unknown_agent' });
        const cwd = agent.projectPath;
        if (!cwd || !path.isAbsolute(cwd) || !isDir(cwd)) return finish({ type: 'error', code: 'no_project' });
        const bin = resolveBin();
        if (!bin) return finish({ type: 'error', code: 'cli_not_found' });
        if (signal.aborted) return finish({ type: 'error', code: 'aborted' });

        let child: ChildProcessWithoutNullStreams;
        try {
          child = spawnFn(bin, claudeArgs(agent.sessionId, req.locale), {
            cwd,
            env: { ...process.env, AGENT_OFFICE_DISABLED: '1' },
            windowsHide: true,
            shell: false,
          });
        } catch {
          return finish({ type: 'error', code: 'cli_not_found' });
        }

        let reply = '';
        let buffer = '';
        let gotResult = false;
        const kill = () => {
          try {
            child.kill();
          } catch {
            // already gone
          }
        };
        const timer = setTimeout(() => {
          kill();
          finish({ type: 'error', code: 'timeout' });
        }, timeoutMs);
        timer.unref?.();
        const onAbort = () => {
          kill();
          finish({ type: 'error', code: 'aborted' });
        };
        signal.addEventListener('abort', onAbort, { once: true });
        const cleanup = () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
        };

        const onLine = (line: string) => {
          if (!line.trim()) return;
          let j: Record<string, unknown>;
          try {
            j = JSON.parse(line) as Record<string, unknown>;
          } catch {
            return;
          }
          if (j.type === 'stream_event') {
            const ev = j.event as { type?: string; delta?: { type?: string; text?: unknown } } | undefined;
            if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
              if (reply.length < MAX_REPLY_CHARS) {
                const text = ev.delta.text.slice(0, MAX_REPLY_CHARS - reply.length);
                reply += text;
                emit({ type: 'delta', text });
              }
            }
          } else if (j.type === 'result') {
            gotResult = true;
            const text = typeof j.result === 'string' ? j.result.slice(0, MAX_REPLY_CHARS) : reply;
            cleanup();
            if (j.is_error === true) finish({ type: 'error', code: 'agent_failed' });
            else finish({ type: 'done', text: text || reply });
          }
        };

        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => {
          buffer += chunk;
          let nl = buffer.indexOf('\n');
          while (nl >= 0) {
            onLine(buffer.slice(0, nl));
            buffer = buffer.slice(nl + 1);
            nl = buffer.indexOf('\n');
          }
          if (buffer.length > 1_000_000) buffer = ''; // runaway line: drop it
        });
        // stderr is drained and discarded: it may contain user data and is never logged.
        child.stderr.on('data', () => {});
        child.on('error', (err: NodeJS.ErrnoException) => {
          cleanup();
          finish({ type: 'error', code: err.code === 'ENOENT' ? 'cli_not_found' : 'agent_failed' });
        });
        child.on('close', () => {
          if (buffer) onLine(buffer);
          cleanup();
          if (!gotResult) finish(reply ? { type: 'done', text: reply } : { type: 'error', code: 'agent_failed' });
        });
        child.stdin.on('error', () => {});
        emit({ type: 'start' });
        child.stdin.end(buildPrompt(req), 'utf8');
      });
    },
  };
}
