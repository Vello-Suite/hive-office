import { describe, expect, it } from 'vitest';
import { Ponte, type MensagemDaPonte } from '../server/ponte/ponte.ts';

/** Codex falso: guarda o que a Iris recebeu e responde quando o teste manda. */
function irisFalsa() {
  const recebidas: string[] = [];
  const pendentes: Array<{ ok: (t: string) => void; falha: (e: Error) => void }> = [];
  return {
    recebidas,
    responder: (texto: string) => pendentes.shift()?.ok(texto),
    falhar: (e: Error) => pendentes.shift()?.falha(e),
    enviar: (texto: string) =>
      new Promise<string>((ok, falha) => {
        recebidas.push(texto);
        pendentes.push({ ok, falha });
      }),
  };
}

const esperar = () => new Promise((r) => setTimeout(r, 0));

function montar(limite = 10, relogio = { agora: 0 }) {
  const iris = irisFalsa();
  const gravadas: MensagemDaPonte[] = [];
  const ponte = new Ponte({
    enviarParaIris: (t) => iris.enviar(t),
    gravar: (m) => gravadas.push(m),
    limite,
    janelaMs: 60_000,
    agora: () => relogio.agora,
  });
  return { iris, gravadas, ponte, relogio };
}

describe('Ponte', () => {
  it('leva a fala do Ethan à Iris e devolve a resposta dela ao Ethan', async () => {
    const { iris, ponte, gravadas } = montar();
    ponte.doEthan('Pode juntar com merge?');
    await esperar();
    expect(iris.recebidas[0]).toContain('Pode juntar com merge?');
    expect(iris.recebidas[0]).toContain('Ethan');

    const escuta = ponte.escutarEthan();
    iris.responder('Juntei e enviei.');
    expect((await escuta).map((m) => m.texto)).toEqual(['Juntei e enviei.']);
    expect(gravadas.map((m) => `${m.de}>${m.para.join(',')}`)).toEqual(['ethan>iris', 'iris>ethan']);
  });

  it('entrega à Iris uma mensagem por vez, na ordem', async () => {
    const { iris, ponte } = montar();
    ponte.doEthan('primeira');
    ponte.doEthan('segunda');
    await esperar();
    expect(iris.recebidas).toHaveLength(1);
    iris.responder('ok 1');
    await esperar();
    expect(iris.recebidas[1]).toContain('segunda');
  });

  it('para sozinha no limite e só volta quando o Ricardo libera', async () => {
    const { iris, ponte } = montar(2);
    ponte.doEthan('um');
    await esperar();
    iris.responder('dois');
    await esperar();
    expect(ponte.estado().pausada).toBe('limite');
    expect(() => ponte.doEthan('três')).toThrow('pausada');

    ponte.continuar();
    expect(ponte.estado().pausada).toBe(null);
    expect(() => ponte.doEthan('três')).not.toThrow();
  });

  it('falas espaçadas não param a ponte: o limite conta só as da última janela', async () => {
    const { iris, ponte, relogio } = montar(2);
    ponte.doEthan('um');
    await esperar();
    relogio.agora = 61_000;
    iris.responder('dois');
    await esperar();
    expect(ponte.estado().pausada).toBe(null);
    relogio.agora = 122_000;
    expect(() => ponte.doEthan('três')).not.toThrow();
    expect(ponte.estado().pausada).toBe(null);
  });

  it('Parar do Ricardo corta a conversa; a fala dele chega aos dois e libera', async () => {
    const { iris, ponte } = montar();
    ponte.parar();
    expect(() => ponte.doEthan('x')).toThrow('pausada');

    const escuta = ponte.escutarEthan();
    ponte.doRicardo('Façam com merge.');
    expect((await escuta)[0]).toMatchObject({ de: 'ricardo', texto: 'Façam com merge.' });
    await esperar();
    expect(iris.recebidas[0]).toContain('Ricardo');
    expect(ponte.estado().pausada).toBe(null);
  });

  it('falha ao falar com a Iris vira aviso visível para os dois, nunca resposta vazia', async () => {
    const { iris, ponte } = montar();
    ponte.doEthan('oi');
    await esperar();
    const escuta = ponte.escutarEthan();
    iris.falhar(new Error('o Codex não respondeu'));
    const [aviso] = await escuta;
    expect(aviso).toMatchObject({ de: 'ponte', tipo: 'aviso' });
    expect(aviso.texto).toContain('o Codex não respondeu');
  });

  it('turno da Iris sem resposta vira aviso, não mensagem vazia', async () => {
    const { iris, ponte } = montar();
    ponte.doEthan('oi');
    await esperar();
    const escuta = ponte.escutarEthan();
    iris.responder('   ');
    expect((await escuta)[0]).toMatchObject({ de: 'ponte', tipo: 'aviso' });
  });

  it('a escuta que chega depois recebe o que ficou na fila', async () => {
    const { iris, ponte } = montar();
    ponte.doEthan('oi');
    await esperar();
    iris.responder('resposta guardada');
    await esperar();
    expect((await ponte.escutarEthan()).map((m) => m.texto)).toEqual(['resposta guardada']);
  });

  it('troca de conversa da Iris vira aviso uma vez e fica no estado', () => {
    const { ponte } = montar();
    ponte.conversaDaIris({ id: 'a', titulo: 'LAYER' });
    ponte.conversaDaIris({ id: 'a', titulo: 'LAYER' });
    expect(ponte.estado().mensagens.filter((m) => m.tipo === 'aviso')).toHaveLength(1);
    expect(ponte.estado().conversaDaIris).toEqual({ id: 'a', titulo: 'LAYER' });
  });

  it('texto vazio ou grande demais é recusado na entrada', () => {
    const { ponte } = montar();
    expect(() => ponte.doEthan('   ')).toThrow('vazia');
    expect(() => ponte.doEthan('x'.repeat(20_001))).toThrow('grande');
  });
});
