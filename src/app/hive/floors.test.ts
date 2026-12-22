import { describe, expect, it } from 'vitest';
import { SQUADS } from '../../../shared/protocol.ts';
import { SQUAD_PERSONA, boardBySquad, seatAcrossRooms } from './floors.ts';

describe('HIVE squads', () => {
  it('gives every squad a persona', () => {
    for (const s of SQUADS) expect(SQUAD_PERSONA[s]).toBeTruthy();
    expect(SQUAD_PERSONA.themes).toBe('Iris');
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

describe('boardBySquad', () => {
  const issue = (id: string) => ({ id, title: id, url: `https://linear.app/x/issue/${id}`, state: 'In Progress' });
  it('lists every squad with issues in SQUADS order and skips empty ones', () => {
    const groups = boardBySquad({ status: 'ok', updatedAt: 1, issues: { themes: [issue('VEL-3')], dev: [issue('VEL-1'), issue('VEL-2')], cs: [] } });
    expect(groups.map((g) => g.squad)).toEqual(['dev', 'themes']);
    expect(groups[0].issues.map((i) => i.id)).toEqual(['VEL-1', 'VEL-2']);
  });
  it('is empty without a board or without issues', () => {
    expect(boardBySquad(undefined)).toEqual([]);
    expect(boardBySquad({ status: 'no-key', updatedAt: 0, issues: {} })).toEqual([]);
  });
});
