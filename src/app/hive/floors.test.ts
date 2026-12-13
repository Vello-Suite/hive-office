import { describe, expect, it } from 'vitest';
import type { AgentSnapshot } from '../../../shared/protocol.ts';
import { defaultFloor, floorList, tally } from './floors.ts';

const agent = (company: string, state: AgentSnapshot['state'] = 'working') => ({ company, state }) as AgentSnapshot;

describe('HIVE floor helpers', () => {
  const floors = [{ name: 'Pixel', hive: false }, { name: 'Vello Suite', hive: true }];

  it('lists config floors, then companies only seen on agents, then outside', () => {
    expect(floorList(floors, [agent('Nova'), agent('outside'), agent('Pixel')]).map((f) => f.name)).toEqual(['Pixel', 'Vello Suite', 'Nova', 'outside']);
  });

  it('opens on the first hive floor', () => {
    expect(defaultFloor(floors)).toBe('Vello Suite');
    expect(defaultFloor([{ name: 'Pixel', hive: false }])).toBe('Pixel');
    expect(defaultFloor([])).toBeNull();
  });

  it('counts connected agents and the ones waiting for the user', () => {
    const list = [agent('Pixel'), agent('Pixel', 'waiting'), agent('Pixel', 'disconnected'), agent('Vello Suite', 'waiting')];
    expect(tally(list, (a) => a.company === 'Pixel')).toEqual({ agents: 2, waiting: 1 });
  });
});
