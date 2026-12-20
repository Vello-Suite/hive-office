import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../server/app.ts';
import { CHAT_TOKEN_HEADER, type ChatInfo } from '../shared/chat.ts';
import { TOKEN_HEADER } from '../shared/protocol.ts';
import { rawRequest } from './helpers/http.ts';
import { makeTempDir } from './helpers/tmp.ts';

const TOKEN = 'token-de-teste-da-ponte-1234567890';
let server: RunningServer;
let port: number;
let chatToken: string;
let dir: string;
let limpar: () => void;
const recebidas: string[] = [];

const json = { 'content-type': 'application/json' };

beforeAll(async () => {
  ({ dir, cleanup: limpar } = makeTempDir());
  server = await startServer({
    port: 0,
    token: TOKEN,
    staticDir: null,
    quiet: true,
    chat: true,
    ponte: {
      irisThreadId: 'conversa-de-teste',
      arquivo: path.join(dir, 'ponte.jsonl'),
      enviarParaIris: async (texto) => {
        recebidas.push(texto);
        return 'Recebido pela Iris.';
      },
    },
  });
  port = server.port;
  chatToken = (await rawRequest(port, { path: '/api/chat' })).json<ChatInfo>().token ?? '';
});

afterAll(async () => {
  await server?.close();
  limpar?.();
});

describe('rotas da ponte', () => {
  it('fala do Ethan exige a chave do serviço', async () => {
    const sem = await rawRequest(port, { method: 'POST', path: '/api/ponte/ethan', headers: json, body: '{"texto":"oi"}' });
    expect(sem.status).toBe(401);
    const errada = await rawRequest(port, {
      method: 'POST',
      path: '/api/ponte/ethan',
      headers: { ...json, [TOKEN_HEADER]: 'outra-chave-qualquer-123456' },
      body: '{"texto":"oi"}',
    });
    expect(errada.status).toBe(403);
  });

  it('o Ethan fala, a Iris responde, a escuta do Ethan recebe e o arquivo grava', async () => {
    const r = await rawRequest(port, {
      method: 'POST',
      path: '/api/ponte/ethan',
      headers: { ...json, [TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ texto: 'Pode juntar com merge?' }),
    });
    expect(r.status).toBe(202);
    const escuta = await rawRequest(port, { path: '/api/ponte/escutar', headers: { [TOKEN_HEADER]: TOKEN } });
    expect(escuta.status).toBe(200);
    expect(escuta.json<{ mensagens: { de: string; texto: string }[] }>().mensagens).toEqual([
      expect.objectContaining({ de: 'iris', texto: 'Recebido pela Iris.' }),
    ]);
    expect(recebidas[0]).toContain('Pode juntar com merge?');
    const linhas = fs.readFileSync(path.join(dir, 'ponte.jsonl'), 'utf8').trim().split('\n');
    expect(linhas.map((l) => JSON.parse(l).de)).toEqual(['ethan', 'iris']);
  });

  it('o painel lê e controla com a chave do chat; sem ela, não', async () => {
    expect((await rawRequest(port, { path: '/api/ponte' })).status).toBe(401);
    const parar = await rawRequest(port, { method: 'POST', path: '/api/ponte/parar', headers: { ...json, [CHAT_TOKEN_HEADER]: chatToken }, body: '{}' });
    expect(parar.status).toBe(200);
    const estado = await rawRequest(port, { path: '/api/ponte', headers: { [CHAT_TOKEN_HEADER]: chatToken } });
    expect(estado.json<{ pausada: string }>().pausada).toBe('ricardo');
    const bloqueada = await rawRequest(port, {
      method: 'POST',
      path: '/api/ponte/ethan',
      headers: { ...json, [TOKEN_HEADER]: TOKEN },
      body: '{"texto":"oi"}',
    });
    expect(bloqueada.status).toBe(409);
  });

  it('sem configuração da ponte, as rotas dizem que ela está desligada', async () => {
    const off = await startServer({ port: 0, token: TOKEN, staticDir: null, quiet: true, chat: true });
    try {
      const r = await rawRequest(off.port, { method: 'POST', path: '/api/ponte/ethan', headers: { ...json, [TOKEN_HEADER]: TOKEN }, body: '{"texto":"oi"}' });
      expect(r.status).toBe(403);
      expect(r.json<{ error: string }>().error).toBe('ponte_desligada');
    } finally {
      await off.close();
    }
  });
});
