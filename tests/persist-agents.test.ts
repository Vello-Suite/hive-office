import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { OfficeEngine } from '../shared/engine.ts';
import { loadAgents, persistAgents } from '../server/persist.ts';

const ev = (sessionId: string, ts: number) => ({ provider: 'claude-code', kind: 'session.start', sessionId, ts, company: 'Acme' }) as never;

it('keeps idle main agents across a restart and drops stale ones', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ao-persist-'));
  const file = path.join(dir, 'agents.json');
  const t0 = 1_000_000;
  const first = new OfficeEngine({}, () => t0);
  first.ingest(ev('a', t0));
  first.ingest(ev('old', t0 - 4 * 60 * 60_000));
  const saver = persistAgents(first, file, 10);
  saver.flush();
  saver.stop();
  expect((fs.statSync(file).mode & 0o777).toString(8)).toBe('600');

  const second = new OfficeEngine({}, () => t0 + 60_000);
  second.ingest(ev('b', t0 + 60_000));
  second.restore(loadAgents(file));
  const keys = second.snapshot().agents.map((a) => a.sessionId).sort();
  expect(keys).toEqual(['a', 'b']);
  const desks = second.snapshot().agents.map((a) => a.deskIndex);
  expect(new Set(desks).size).toBe(desks.length);
  expect(loadAgents(path.join(dir, 'missing.json'))).toEqual([]);
});
