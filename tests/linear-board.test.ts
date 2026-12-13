import { describe, expect, it } from 'vitest';
import { boardFromLinear, startLinearBoard } from '../server/linear.ts';

const node = (identifier: string, squad: string | null, parent = 'squad') => ({
  identifier,
  title: `t ${identifier}`,
  url: `https://linear.app/vello/issue/${identifier}`,
  state: { name: 'In Progress' },
  labels: { nodes: squad ? [{ name: 'Chore', parent: null }, { name: squad, parent: { name: parent } }] : [] },
});
const logger = { debug() {}, info() {}, warn() {}, error() {} } as never;

describe('linear board', () => {
  it('groups issues by squad label and drops the rest', () => {
    const b = boardFromLinear({ data: { issues: { nodes: [node('VEL-1', 'dev'), node('VEL-2', 'infra'), node('VEL-3', null), node('VEL-4', 'root'), node('VEL-5', 'dev', 'other')] } } });
    expect(b.status).toBe('ok');
    expect(b.issues.dev?.map((i) => i.id)).toEqual(['VEL-1']);
    expect(b.issues.infra?.map((i) => i.id)).toEqual(['VEL-2']);
    expect(Object.keys(b.issues).sort()).toEqual(['dev', 'infra']);
  });
  it('throws on an unknown answer instead of showing an empty board', () => {
    expect(() => boardFromLinear({ errors: [{ message: 'x' }] })).toThrow();
    expect(() => boardFromLinear({ data: {} })).toThrow();
  });
  it('reports no-key and error, never an empty ok', async () => {
    const seen: string[] = [];
    const noKey = startLinearBoard({ logger, onChange: (b) => seen.push(b.status), readKey: async () => null, intervalMs: 1e9 });
    await noKey.refresh();
    noKey.stop();
    const failing = startLinearBoard({ logger, onChange: (b) => seen.push(b.status), readKey: async () => 'k', fetchImpl: (async () => new Response('', { status: 401 })) as typeof fetch, intervalMs: 1e9 });
    await failing.refresh();
    failing.stop();
    expect(seen).toContain('no-key');
    expect(seen).toContain('error');
    expect(seen).not.toContain('ok');
  });
});
