/**
 * Keeps the main agents on disk so a restart of the service does not empty the office:
 * saved a couple of seconds after each change (and on close), read back on start.
 * The file lives in the data folder, readable only by the user.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { AgentSnapshot } from '../shared/protocol.ts';
import type { OfficeEngine } from '../shared/engine.ts';

export function loadAgents(file: string): AgentSnapshot[] {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { agents?: unknown };
    if (!Array.isArray(raw.agents)) return [];
    return raw.agents.filter(
      (a): a is AgentSnapshot =>
        !!a &&
        typeof a === 'object' &&
        typeof (a as AgentSnapshot).key === 'string' &&
        typeof (a as AgentSnapshot).sessionId === 'string' &&
        (a as AgentSnapshot).kind === 'main' &&
        Number.isFinite((a as AgentSnapshot).lastEventAt) &&
        Number.isInteger((a as AgentSnapshot).deskIndex) &&
        Array.isArray((a as AgentSnapshot).recent),
    );
  } catch {
    return [];
  }
}

export function persistAgents(engine: OfficeEngine, file: string, delayMs = 2000): { flush(): void; stop(): void } {
  let timer: NodeJS.Timeout | null = null;
  const write = () => {
    timer = null;
    const agents = engine.snapshot().agents.filter((a) => a.kind === 'main' && !a.simulated);
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, agents }), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch {
      // Losing the saved office is harmless: agents come back with their next event.
    }
  };
  const unsubscribe = engine.subscribe(() => {
    if (!timer) {
      timer = setTimeout(write, delayMs);
      timer.unref();
    }
  });
  return {
    flush() {
      if (timer) clearTimeout(timer);
      write();
    },
    stop() {
      unsubscribe();
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
