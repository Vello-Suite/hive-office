import { expect, it } from 'vitest';
import type { AgentSnapshot } from '../../shared/protocol.ts';
import { groupAgents } from './grouping.ts';

it('sidebar lists agents of every floor and room', () => {
  const base = { sessionId: 's', projectName: 'p', createdAt: 0, kind: 'main' };
  const agents = [
    { ...base, key: 'a', name: 'A', company: 'Vello Suite', squad: 'dev' },
    { ...base, key: 'b', name: 'B', sessionId: 't', company: 'Belluz Home', squad: 'orchestrator' },
  ] as unknown as AgentSnapshot[];
  const groups = groupAgents(agents, { project: null, session: null, floor: 'Vello Suite', room: 'dev' });
  expect(groups.flatMap((g) => g.sessions).length).toBe(2);
});
