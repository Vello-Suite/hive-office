import { describe, expect, it } from 'vitest';
import { SQUADS, type AgentSnapshot } from '../../../shared/protocol.ts';
import { defaultFloor, floorList, MAP_ROWS, SQUAD_PERSONA, seatAcrossRooms, tally } from './floors.ts';

const agent = (company: string, state: AgentSnapshot['state'] = 'working') => ({ company, state }) as AgentSnapshot;

describe('HIVE squads', () => {
  it('puts every squad on the map exactly once, with its persona', () => {
    expect(['orchestrator', ...MAP_ROWS.flat()].sort()).toEqual([...SQUADS].sort());
    for (const s of SQUADS) expect(SQUAD_PERSONA[s]).toBeTruthy();
    expect(SQUAD_PERSONA.themes).toBe('Iris');
  });
});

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

describe('seatAcrossRooms', () => {
  const ag = (key: string, squad: 'dev' | 'orchestrator', deskIndex: number) => ({ key, company: 'Vello Suite', squad, deskIndex });
  it('keeps desks inside one room', () => {
    const list = [ag('a', 'dev', 0), ag('b', 'dev', 1)];
    expect(seatAcrossRooms(list)).toBe(list);
  });
  it('moves a repeated desk across rooms to the next free one', () => {
    const out = seatAcrossRooms([ag('a', 'dev', 0), ag('b', 'orchestrator', 0), ag('c', 'orchestrator', 1), ag('d', 'dev', -1)]);
    expect(out.map((x) => x.deskIndex)).toEqual([0, 1, 2, -1]);
  });
});
