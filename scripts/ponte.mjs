#!/usr/bin/env node
// Ponte Ethan ↔ Iris, lado do Ethan (Claude Code). Fala com o serviço do escritório nesta máquina.
//
//   node scripts/ponte.mjs enviar "texto para a Iris"
//   node scripts/ponte.mjs escutar      # espera a próxima fala para o Ethan e termina (rodar em
//                                       # segundo plano: o fim do comando acorda a sessão)
//
// Sai com 0 quando deu certo, 2 quando a ponte está pausada ou desligada, 1 em qualquer outra
// falha, sempre com o motivo no stderr.
import { effectivePort, readConfig } from './lib/paths.mjs';

// O mesmo cabeçalho do gancho (shared/protocol.ts TOKEN_HEADER).
const TOKEN_HEADER_NAME = 'x-agent-office-token';

const [, , acao, ...resto] = process.argv;

function falhar(codigo, msg) {
  console.error(`ponte: ${msg}`);
  process.exit(codigo);
}

const cfg = readConfig();
if (!cfg) falhar(1, 'sem ~/.agent-office-3d/config.json: o escritório não foi instalado nesta máquina');
const base = `http://127.0.0.1:${effectivePort(cfg)}/api/ponte`;
const headers = { [TOKEN_HEADER_NAME]: cfg.token };

async function pedir(caminho, init) {
  let r;
  try {
    r = await fetch(`${base}${caminho}`, { ...init, headers: { ...headers, ...(init?.headers ?? {}) } });
  } catch (e) {
    // Espera longa que estourou o próprio prazo: o "escutar" pergunta de novo.
    if (init?.signal && e.name === 'TimeoutError') return { mensagens: [] };
    falhar(1, `o escritório não respondeu em ${base} (${e.cause?.code ?? e.message})`);
  }
  const corpo = await r.json().catch(() => ({}));
  if (r.status === 403 && corpo.error === 'ponte_desligada') falhar(2, 'a ponte está desligada no escritório');
  if (r.status === 409) falhar(2, corpo.motivo ?? 'a ponte está pausada: o Ricardo precisa liberar');
  if (!r.ok) falhar(1, `o escritório recusou (${r.status} ${corpo.error ?? ''} ${corpo.motivo ?? ''})`.trim());
  return corpo;
}

if (acao === 'enviar') {
  const texto = resto.join(' ').trim();
  if (!texto) falhar(1, 'uso: ponte.mjs enviar "texto"');
  const m = await pedir('/ethan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ texto }) });
  console.log(`enviado à Iris (#${m.id}). A resposta chega pelo "escutar".`);
} else if (acao === 'escutar') {
  for (;;) {
    const { mensagens } = await pedir('/escutar', { signal: AbortSignal.timeout(4.5 * 60_000) });
    if (!mensagens?.length) continue;
    for (const m of mensagens) {
      const quem = { iris: 'Iris', ricardo: 'Ricardo', ponte: 'Ponte (aviso)' }[m.de] ?? m.de;
      console.log(`— ${quem} (#${m.id}):\n${m.texto}\n`);
    }
    break;
  }
} else {
  falhar(1, 'uso: ponte.mjs enviar "texto" | ponte.mjs escutar');
}
