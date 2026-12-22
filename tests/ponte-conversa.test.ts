import { describe, expect, it } from 'vitest';
import { escolherConversa } from '../server/ponte/codex.ts';

const HQ = '/Volumes/SSD/Vello HQ';
const pastas = [HQ, '/Users/r/vello-wt/tema-'];

describe('escolherConversa', () => {
  it('fica com a aberta mais recente numa pasta da Iris', () => {
    const c = escolherConversa(
      [
        { id: 'velha', cwd: HQ, updatedAt: 100, name: 'Velha' },
        { id: 'nova', cwd: '/Users/r/vello-wt/tema-vello-layer', updatedAt: 300, name: 'Nova' },
        { id: 'fora', cwd: '/tmp/outra', updatedAt: 900, name: 'Fora' },
      ],
      pastas,
    );
    expect(c).toEqual({ id: 'nova', titulo: 'Nova' });
  });

  it('pasta com nome parecido não conta', () => {
    expect(escolherConversa([{ id: 'x', cwd: `${HQ} cópia`, updatedAt: 1 }], pastas)).toBeNull();
    expect(escolherConversa([{ id: 'y', cwd: `${HQ}/apps`, updatedAt: 1 }], pastas)).toEqual({ id: 'y', titulo: 'sem título' });
  });

  it('nenhuma aberta numa pasta da Iris dá null, nunca a primeira da lista', () => {
    expect(escolherConversa([], pastas)).toBeNull();
    expect(escolherConversa([{ id: 'z', cwd: '/tmp', updatedAt: 5 }], pastas)).toBeNull();
  });

  it('título vem do nome, depois do começo da conversa', () => {
    expect(escolherConversa([{ id: 'a', cwd: HQ, updatedAt: 1, preview: 'Abrir squad themes e seguir' }], pastas)?.titulo).toBe('Abrir squad themes e seguir');
  });
});
