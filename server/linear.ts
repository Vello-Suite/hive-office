/**
 * Linear board: issues In Progress / In Review that carry a label of the `squad` group, polled
 * every minute and grouped by squad room. The key is read from the macOS Keychain on every poll,
 * so adding it later turns the board on without a restart. No key or a Linear failure is
 * reported as such (status no-key / error), never as an empty board.
 */
import { execFile } from 'node:child_process';
import { isSquad, sanitizeBoardIssue, BOARD_MAX_PER_ROOM, type Board, type BoardIssue, type SquadId } from '../shared/protocol.ts';
import type { Logger } from './core/log.ts';

export const LINEAR_KEYCHAIN_SERVICE = 'hive-office-linear';
const LINEAR_URL = 'https://api.linear.app/graphql';
const STATES = ['In Progress', 'In Review'];
const QUERY = `query Board($states: [String!]) {
  issues(first: 250, filter: { state: { name: { in: $states } }, labels: { some: { parent: { name: { eq: "squad" } } } } }) {
    nodes { identifier title url state { name } labels { nodes { name parent { name } } } }
  }
}`;

/** Reads the key from the Keychain; null when there is none (or not on macOS). */
export function readKeychainKey(service = LINEAR_KEYCHAIN_SERVICE): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('security', ['find-generic-password', '-s', service, '-w'], { timeout: 5000 }, (err, stdout) => {
      const key = String(stdout ?? '').trim();
      resolve(err || !key ? null : key);
    });
  });
}

/** Groups Linear's GraphQL answer by squad room. Throws on a shape it does not know. */
export function boardFromLinear(json: unknown, now = Date.now()): Board {
  const data = (json as { data?: { issues?: { nodes?: unknown } }; errors?: unknown }) ?? {};
  if (data.errors) throw new Error('Linear answered with errors');
  const nodes = data.data?.issues?.nodes;
  if (!Array.isArray(nodes)) throw new Error('Linear answer has no issues');
  const issues: Board['issues'] = {};
  type Node = {
    identifier?: unknown;
    title?: unknown;
    url?: unknown;
    state?: { name?: unknown } | null;
    labels?: { nodes?: Array<{ name?: unknown; parent?: { name?: unknown } | null } | null> } | null;
  };
  for (const n of nodes as Node[]) {
    const squad = (n?.labels?.nodes ?? []).find((l) => l?.parent?.name === 'squad' && isSquad(l?.name))?.name as SquadId | undefined;
    if (!squad) continue;
    const issue: BoardIssue | null = sanitizeBoardIssue({ id: n.identifier, title: n.title, url: n.url, state: n.state?.name });
    if (!issue) continue;
    const list = (issues[squad] ??= []);
    if (list.length < BOARD_MAX_PER_ROOM) list.push(issue);
  }
  return { status: 'ok', issues, updatedAt: now };
}

export interface LinearBoardOptions {
  logger: Logger;
  onChange: (board: Board) => void;
  readKey?: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  intervalMs?: number;
}

export interface LinearBoard {
  current(): Board;
  refresh(): Promise<void>;
  stop(): void;
}

export function startLinearBoard(opts: LinearBoardOptions): LinearBoard {
  const readKey = opts.readKey ?? (() => readKeychainKey());
  const fetchImpl = opts.fetchImpl ?? fetch;
  let board: Board = { status: 'no-key', issues: {}, updatedAt: 0 };
  let lastJson = '';

  const set = (next: Board) => {
    board = next;
    const json = JSON.stringify({ s: next.status, i: next.issues });
    if (json !== lastJson) {
      lastJson = json;
      opts.onChange(next);
    }
  };

  const refresh = async () => {
    const key = await readKey();
    if (!key) return set({ status: 'no-key', issues: {}, updatedAt: Date.now() });
    try {
      const res = await fetchImpl(LINEAR_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: key },
        body: JSON.stringify({ query: QUERY, variables: { states: STATES } }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`Linear HTTP ${res.status}`);
      set(boardFromLinear(await res.json()));
    } catch (err) {
      opts.logger.warn(`linear board: ${(err as Error).message}`);
      set({ status: 'error', issues: board.issues, updatedAt: Date.now() });
    }
  };

  void refresh();
  const timer = setInterval(() => void refresh(), opts.intervalMs ?? 60_000);
  timer.unref();
  return { current: () => board, refresh, stop: () => clearInterval(timer) };
}
