/**
 * Runs one chat reply through an agent CLI that prints JSON lines (Claude Code, Codex): checks
 * the agent, spawns the CLI without a shell in the agent's project folder with the message on
 * stdin, turns its lines into chat events, and stops it on timeout or abort. Each adapter gives
 * only its executable, arguments, prompt and a line parser.
 */
import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ChatStreamEvent } from '../../shared/chat.ts';
import type { ChatRequest } from './types.ts';

export const CHAT_TIMEOUT_MS = 180_000;
/** Never starts with "-": it is passed as an argument value and must not read as a flag. */
const SESSION_ID = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/;
const MAX_REPLY_CHARS = 8000;

export type SpawnFn = (cmd: string, args: string[], opts: SpawnOptionsWithoutStdio) => ChildProcessWithoutNullStreams;

/** What one JSON line means: a piece of the reply, the final reply, a failure, or nothing. */
export type LineStep = { delta: string } | { final: string } | { failed: true } | null;
export type LineParser = (line: Record<string, unknown>) => LineStep;

export interface CliChatOptions {
  spawnFn?: SpawnFn;
  /** Absolute path of the executable; null when it is not installed. */
  resolveBin: () => string | null;
  timeoutMs?: number;
}

export interface CliChatRun {
  args: (sessionId: string) => string[];
  input: string;
  /** A fresh parser per reply (it may keep state across lines). */
  parser: LineParser;
}

/** Absolute override from `overrideVar` first, then PATH. Never through a shell. */
export function findCliBinary(name: string, overrideVar: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  const override = env[overrideVar];
  if (override && path.isAbsolute(override) && isFile(override)) return override;
  const file = platform === 'win32' ? `${name}.exe` : name;
  for (const dir of (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean)) {
    const bin = path.join(dir, file);
    if (isFile(bin)) return bin;
  }
  return null;
}

export function isFile(p: string): boolean {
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

/** Never rejects: every failure ends as `{ type: 'error', code }`. */
export function runCliChat(req: ChatRequest, emit: (e: ChatStreamEvent) => void, signal: AbortSignal, opts: CliChatOptions, run: CliChatRun): Promise<void> {
  const spawnFn: SpawnFn = opts.spawnFn ?? ((cmd, args, o) => spawn(cmd, args, o));
  const timeoutMs = opts.timeoutMs ?? CHAT_TIMEOUT_MS;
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
    const bin = opts.resolveBin();
    if (!bin) return finish({ type: 'error', code: 'cli_not_found' });
    if (signal.aborted) return finish({ type: 'error', code: 'aborted' });

    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawnFn(bin, run.args(agent.sessionId), {
        cwd,
        // The copy's own hooks must not add a new character to the office.
        env: { ...process.env, AGENT_OFFICE_DISABLED: '1' },
        windowsHide: true,
        shell: false,
      });
    } catch {
      return finish({ type: 'error', code: 'cli_not_found' });
    }

    let reply = '';
    let buffer = '';
    let gotFinal = false;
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
      if (!line.trim() || gotFinal) return;
      let j: unknown;
      try {
        j = JSON.parse(line);
      } catch {
        return; // CLIs also print plain log lines
      }
      if (!j || typeof j !== 'object' || Array.isArray(j)) return;
      const step = run.parser(j as Record<string, unknown>);
      if (!step) return;
      if ('delta' in step) {
        if (reply.length < MAX_REPLY_CHARS) {
          const text = step.delta.slice(0, MAX_REPLY_CHARS - reply.length);
          reply += text;
          emit({ type: 'delta', text });
        }
        return;
      }
      gotFinal = true;
      cleanup();
      if ('failed' in step) finish({ type: 'error', code: 'agent_failed' });
      else finish({ type: 'done', text: step.final.slice(0, MAX_REPLY_CHARS) || reply });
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
      if (!gotFinal) finish(reply ? { type: 'done', text: reply } : { type: 'error', code: 'agent_failed' });
    });
    child.stdin.on('error', () => {});
    emit({ type: 'start' });
    child.stdin.end(run.input, 'utf8');
  });
}
