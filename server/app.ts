/**
 * Agent Office 3D local service: node:http + ws, no framework.
 *
 *   GET  /api/health             liveness + metadata
 *   GET  /api/state              current OfficeSnapshot
 *   POST /api/events/:provider   ingest (token + JSON envelope -> adapter -> engine)
 *   GET  /api/chat               is agent chat on? (+ per-run chat token)
 *   POST /api/chat/:agentKey     chat with an agent (opt-in, read-only fork; NDJSON stream)
 *   /api/ponte...                ponte Ethan ↔ Iris (server/ponte; opt-in, needs chat on)
 *   WS   /ws                     hello snapshot, then live engine changes
 *   *                            static UI from staticDir with SPA fallback
 *
 * Local-first and hardened: loopback bind by default, Host/Origin checks,
 * constant-time token check, bounded bodies, rate limit, no CORS, strict
 * security headers. Request bodies are never logged or echoed.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OfficeEngine, type EngineOptions } from '../shared/engine.ts';
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  EMPTY_BOARD,
  PROTOCOL_VERSION,
  TOKEN_HEADER,
  type Floor,
  type NormalizedEvent,
  type ProviderId,
} from '../shared/protocol.ts';
import { CHAT_MAX_BODY_BYTES, CHAT_TOKEN_HEADER, parseChatBody, type ChatInfo, type ChatStreamEvent } from '../shared/chat.ts';
import { getAdapter, listProviders } from './adapters/index.ts';
import { createChatRegistry, type AgentChatAdapter } from './chat/index.ts';
import { enviarParaCodex } from './ponte/codex.ts';
import { Ponte, type MensagemDaPonte } from './ponte/ponte.ts';
import type { ProviderAdapter } from './adapters/types.ts';
import { readBody } from './core/body.ts';
import { createLogger, type Logger } from './core/log.ts';
import { FixedWindowLimiter } from './core/rate-limit.ts';
import {
  applySecurityHeaders,
  headerValue,
  isAllowedHost,
  isAllowedOrigin,
  isLoopbackBindHost,
  normalizeAllowedHost,
  tokensEqual,
  urlHost,
} from './core/security.ts';
import { createStaticHandler } from './core/static.ts';
import { createWsHub, rejectUpgrade } from './core/ws-hub.ts';
import { startLinearBoard, type LinearBoard } from './linear.ts';
import { loadAgents, persistAgents } from './persist.ts';
import { SERVER_NAME, SERVER_VERSION } from './version.ts';

export const MAX_BODY_BYTES = 64 * 1024;
export const RATE_LIMIT = { limit: 1000, windowMs: 10_000 } as const;
/** Upper bound of events accepted from a single request (adapters normally emit 1). */
const MAX_EVENTS_PER_REQUEST = 100;
const PROVIDER_SEGMENT = /^[a-z0-9][a-z0-9-]{0,31}$/;

export interface StartServerOptions {
  port?: number;
  host?: string;
  token: string;
  /** Directory with the built UI. Default: <repo>/dist. `null` disables static serving (API only). */
  staticDir?: string | null;
  quiet?: boolean;
  verbose?: boolean;
  /**
   * Allow binding to non-loopback interfaces. The Host check stays on: loopback names,
   * IP literals and `allowedHosts` are accepted; other DNS names are rejected (DNS rebinding).
   */
  allowRemote?: boolean;
  /** Extra Host names accepted with allowRemote (--allowed-host). */
  allowedHosts?: string[];
  /** `npm run dev`: also trust the Vite dev server origin/host on port 5173. Off for `npm start`. */
  devMode?: boolean;
  /** Extra adapters (override/augment the built-in registry; used by tests and future plugins). */
  adapters?: ProviderAdapter[];
  /**
   * Agent chat (POST /api/chat/:key). Off by default ("chat": true in config.json). Never
   * available with allowRemote: only this machine may make an agent answer.
   */
  chat?: boolean;
  /** Extra / replacement chat adapters (tests). */
  chatAdapters?: AgentChatAdapter[];
  /** Max chat requests per minute. Default 30. */
  chatRateLimit?: number;
  /** Engine tuning (tests). */
  engineOptions?: Partial<EngineOptions>;
  /** Ingest rate limit. Default 1000 requests / 10 s. */
  rateLimit?: { limit: number; windowMs: number };
  /** Engine tick interval in ms. Default 1000. */
  tickMs?: number;
  logger?: Logger;
  /** Company floors sent to the UI (config.json `companies`). */
  floors?: Floor[];
  /** Poll the Linear board (key in the macOS Keychain). Off in tests. */
  linearBoard?: boolean;
  /** File where main agents are kept across restarts. Off when absent (tests). */
  agentsFile?: string;
  /**
   * Ponte Ethan ↔ Iris (config.json `ponte.pastas` = pastas onde a Iris abre o Codex; a conversa
   * é escolhida a cada fala). Só liga com o chat ligado (loopback). `enviarParaIris` troca o Codex
   * de verdade nos testes.
   */
  ponte?: { pastas: string[]; arquivo?: string; enviarParaIris?: (texto: string) => Promise<string> };
}

export interface RunningServer {
  port: number;
  host: string;
  url: string;
  close(): Promise<void>;
  engine: OfficeEngine;
  /** Agent chat is on (config "chat": true and loopback only). */
  chatEnabled: boolean;
  /** Ponte Ethan ↔ Iris ligada (configurada e com o chat ligado). */
  ponteAtiva: boolean;
}

/** <repo>/dist relative to this module (works from server/app.ts and from dist-server/server.mjs). */
export function defaultStaticDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
}

type ErrorCode =
  | 'bad_request'
  | 'forbidden_host'
  | 'forbidden_origin'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'method_not_allowed'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'invalid_json'
  | 'invalid_payload'
  | 'rate_limited'
  | 'chat_disabled'
  | 'unknown_agent'
  | 'simulated_agent'
  | 'unsupported_provider'
  | 'busy'
  | 'ponte_desligada'
  | 'ponte_pausada'
  | 'internal_error';

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  const data = JSON.stringify(body);
  res.statusCode = status;
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', String(Buffer.byteLength(data)));
  res.end(data);
}

function sendError(res: ServerResponse, status: number, error: ErrorCode, headers: Record<string, string> = {}): void {
  sendJson(res, status, { error }, headers);
}

function isJsonContentType(value: string | undefined): boolean {
  if (!value) return false;
  return value.split(';')[0].trim().toLowerCase() === 'application/json';
}

export async function startServer(opts: StartServerOptions): Promise<RunningServer> {
  if (typeof opts.token !== 'string' || opts.token.length < 16) {
    throw new Error('startServer: a token of at least 16 characters is required.');
  }
  const host = (opts.host ?? DEFAULT_HOST).trim() || DEFAULT_HOST;
  const allowRemote = Boolean(opts.allowRemote);
  const devMode = Boolean(opts.devMode);
  const allowedHosts = (opts.allowedHosts ?? [])
    .map((h) => normalizeAllowedHost(h))
    .filter((h): h is string => h !== null);
  const hostCheck = { allowRemote, allowedHosts, devMode };
  if (!allowRemote && !isLoopbackBindHost(host)) {
    throw new Error(
      `Refusing to listen on "${host}": Agent Office 3D only binds to loopback (127.0.0.1) by default. ` +
        'Pass --allow-remote if you really want to expose it on your network.',
    );
  }
  const requestedPort = opts.port ?? DEFAULT_PORT;
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new Error(`Invalid port: ${String(opts.port)}`);
  }

  const logger = opts.logger ?? createLogger({ quiet: opts.quiet, verbose: opts.verbose });
  const token = opts.token;
  const engine = new OfficeEngine(opts.engineOptions);
  const staticHandler = createStaticHandler(opts.staticDir === undefined ? defaultStaticDir() : opts.staticDir);
  const rate = opts.rateLimit ?? RATE_LIMIT;
  const limiter = new FixedWindowLimiter(rate.limit, rate.windowMs);
  const startedAt = Date.now();

  const extraAdapters = new Map<string, ProviderAdapter>();
  for (const a of opts.adapters ?? []) extraAdapters.set(a.id, a);
  const resolveAdapter = (id: string): ProviderAdapter | undefined => {
    const extra = extraAdapters.get(id);
    if (extra) return extra.implemented ? extra : undefined;
    return getAdapter(id);
  };
  const providers = (): ProviderId[] => {
    const set = new Set<ProviderId>(listProviders());
    for (const a of extraAdapters.values()) if (a.implemented) set.add(a.id);
    return [...set];
  };

  let boundPort = requestedPort;

  /* ------------------------------- chat state ------------------------------ */
  const chatEnabled = Boolean(opts.chat) && !allowRemote;
  // A fresh token per run: the page fetches it from GET /api/chat (same-origin only, no CORS).
  const chatToken = crypto.randomBytes(24).toString('hex');
  const chatAdapter = createChatRegistry(opts.chatAdapters);
  const chatLimiter = new FixedWindowLimiter(opts.chatRateLimit ?? 30, 60_000);
  const activeChats = new Map<string, AbortController>();
  const MAX_ACTIVE_CHATS = 3;

  /* ------------------------------ ponte state ------------------------------ */
  let ponte: Ponte | null = null;
  if (opts.ponte && chatEnabled) {
    const { pastas, arquivo } = opts.ponte;
    const historico: MensagemDaPonte[] = [];
    if (arquivo && fs.existsSync(arquivo)) {
      for (const linha of fs.readFileSync(arquivo, 'utf8').split('\n')) {
        if (!linha.trim()) continue;
        try {
          historico.push(JSON.parse(linha) as MensagemDaPonte);
        } catch {
          logger.warn('ponte: linha ilegível no histórico (ignorada)');
        }
      }
    }
    const p: Ponte = new Ponte({
      historico,
      gravar: arquivo
        ? (m) => {
            try {
              fs.appendFileSync(arquivo, `${JSON.stringify(m)}\n`, { mode: 0o600 });
            } catch (e) {
              logger.error(`ponte: não gravou o histórico: ${(e as Error).message}`);
            }
          }
        : undefined,
      enviarParaIris:
        opts.ponte.enviarParaIris ??
        ((texto) =>
          enviarParaCodex(texto, {
            pastas,
            aoEscolher: (c) => p.conversaDaIris(c),
            aoPedirAprovacao: () => p.aviso('A Iris pediu uma aprovação: responda no Codex. A ponte não aprova nada.'),
          })),
    });
    ponte = p;
  }

  async function lerTexto(req: IncomingMessage, res: ServerResponse): Promise<string | null> {
    if (!isJsonContentType(headerValue(req.headers['content-type']))) {
      sendError(res, 415, 'unsupported_media_type');
      return null;
    }
    const body = await readBody(req, MAX_BODY_BYTES);
    if (!body.ok) {
      if (body.reason === 'too_large') sendError(res, 413, 'payload_too_large', { Connection: 'close' });
      else res.destroy();
      return null;
    }
    try {
      const t = (JSON.parse(body.body.toString('utf8')) as { texto?: unknown }).texto;
      return typeof t === 'string' ? t : '';
    } catch {
      sendError(res, 400, 'invalid_json');
      return null;
    }
  }

  /** Ethan (CLI desta máquina): chave do serviço. Painel: chave do chat (mesma origem). */
  async function handlePonte(req: IncomingMessage, res: ServerResponse, rota: string): Promise<void> {
    if (!ponte) return sendError(res, 403, 'ponte_desligada');
    const doEthan = rota === 'ethan' || rota === 'escutar';
    const fornecida = headerValue(req.headers[doEthan ? TOKEN_HEADER : CHAT_TOKEN_HEADER]);
    if (!fornecida) return sendError(res, 401, 'unauthorized');
    if (!tokensEqual(fornecida, doEthan ? token : chatToken)) return sendError(res, 403, 'forbidden');

    if (rota === '' || rota === 'escutar') {
      if (req.method !== 'GET') return sendError(res, 405, 'method_not_allowed', { Allow: 'GET' });
      if (rota === '') return sendJson(res, 200, ponte.estado());
      // Espera longa: devolve quando chega fala para o Ethan, ou vazio depois de 3 min (o "escutar"
      // pergunta de novo). O "escutar" desiste em 4,5 min, abaixo dos 5 min que o fetch do Node
      // espera pelos cabeçalhos. A folga é para o relógio do serviço em segundo plano, que o macOS
      // atrasa: com 4 min, a resposta vazia chegou aos 281 s, depois de o "escutar" já ter desistido.
      const ac = new AbortController();
      const relogio = setTimeout(() => ac.abort(), 3 * 60_000);
      res.on('close', () => ac.abort());
      const mensagens = await ponte.escutarEthan(ac.signal);
      clearTimeout(relogio);
      if (!res.destroyed) sendJson(res, 200, { mensagens });
      return;
    }
    if (req.method !== 'POST') return sendError(res, 405, 'method_not_allowed', { Allow: 'POST' });
    if (rota === 'parar') {
      ponte.parar();
      return sendJson(res, 200, ponte.estado());
    }
    if (rota === 'continuar') {
      ponte.continuar();
      return sendJson(res, 200, ponte.estado());
    }
    if (rota !== 'ethan' && rota !== 'ricardo') return sendError(res, 404, 'not_found');
    const texto = await lerTexto(req, res);
    if (texto === null) return;
    try {
      const m = rota === 'ethan' ? ponte.doEthan(texto) : ponte.doRicardo(texto);
      sendJson(res, 202, m);
    } catch (e) {
      const motivo = (e as Error).message;
      if (motivo.startsWith('ponte pausada')) return sendJson(res, 409, { error: 'ponte_pausada', motivo });
      sendJson(res, 400, { error: 'invalid_payload', motivo });
    }
  }

  /* ------------------------------- API routes ------------------------------ */

  async function handleIngest(req: IncomingMessage, res: ServerResponse, providerId: string): Promise<void> {
    if (req.method !== 'POST') {
      sendError(res, 405, 'method_not_allowed', { Allow: 'POST' });
      return;
    }
    if (!limiter.take()) {
      sendError(res, 429, 'rate_limited', { 'Retry-After': String(limiter.retryAfterSeconds()) });
      return;
    }
    const provided = headerValue(req.headers[TOKEN_HEADER]);
    if (provided === undefined || provided === '') {
      sendError(res, 401, 'unauthorized');
      return;
    }
    if (!tokensEqual(provided, token)) {
      sendError(res, 403, 'forbidden');
      return;
    }
    const adapter = PROVIDER_SEGMENT.test(providerId) ? resolveAdapter(providerId) : undefined;
    if (!adapter) {
      sendError(res, 404, 'not_found');
      return;
    }
    if (!isJsonContentType(headerValue(req.headers['content-type']))) {
      sendError(res, 415, 'unsupported_media_type');
      return;
    }
    const body = await readBody(req, MAX_BODY_BYTES);
    if (!body.ok) {
      if (body.reason === 'too_large') sendError(res, 413, 'payload_too_large', { Connection: 'close' });
      else res.destroy();
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.body.toString('utf8'));
    } catch {
      sendError(res, 400, 'invalid_json');
      return;
    }
    const receivedAt = Date.now();
    let events: NormalizedEvent[];
    try {
      events = adapter.normalize(parsed, receivedAt);
    } catch {
      logger.warn(`${adapter.id} adapter rejected a payload`);
      sendError(res, 400, 'invalid_payload');
      return;
    }
    if (!Array.isArray(events)) events = [];
    let accepted = 0;
    const kinds: string[] = [];
    for (const ev of events.slice(0, MAX_EVENTS_PER_REQUEST)) {
      try {
        engine.ingest(ev);
        accepted += 1;
        kinds.push(ev.kind);
      } catch {
        logger.warn('engine failed to ingest an event (ignored)');
      }
    }
    logger.debug(`ingest ${adapter.id}: ${accepted} event(s)${kinds.length ? ` [${kinds.join(', ')}]` : ''}`);
    sendJson(res, 202, { accepted });
  }

  function chatInfo(): ChatInfo {
    if (chatEnabled) return { enabled: true, token: chatToken };
    return { enabled: false, reason: allowRemote && opts.chat ? 'remote' : 'disabled' };
  }

  async function handleChat(req: IncomingMessage, res: ServerResponse, agentKey: string): Promise<void> {
    if (req.method !== 'POST') return sendError(res, 405, 'method_not_allowed', { Allow: 'POST' });
    if (!chatEnabled) return sendError(res, 403, 'chat_disabled');
    const provided = headerValue(req.headers[CHAT_TOKEN_HEADER]);
    if (!provided) return sendError(res, 401, 'unauthorized');
    if (!tokensEqual(provided, chatToken)) return sendError(res, 403, 'forbidden');
    if (!isJsonContentType(headerValue(req.headers['content-type']))) return sendError(res, 415, 'unsupported_media_type');
    if (!chatLimiter.take()) return sendError(res, 429, 'rate_limited', { 'Retry-After': String(chatLimiter.retryAfterSeconds()) });
    const body = await readBody(req, CHAT_MAX_BODY_BYTES);
    if (!body.ok) {
      if (body.reason === 'too_large') sendError(res, 413, 'payload_too_large', { Connection: 'close' });
      else res.destroy();
      return;
    }
    let parsed: ReturnType<typeof parseChatBody>;
    try {
      parsed = parseChatBody(JSON.parse(body.body.toString('utf8')));
    } catch {
      return sendError(res, 400, 'invalid_json');
    }
    if (!parsed) return sendError(res, 400, 'invalid_payload');
    const agent = engine.snapshot().agents.find((a) => a.key === agentKey);
    if (!agent) return sendError(res, 404, 'unknown_agent');
    if (agent.simulated) return sendError(res, 409, 'simulated_agent');
    const adapter = chatAdapter(agent.provider);
    if (!adapter) return sendError(res, 400, 'unsupported_provider');
    // Subagents share their session: one conversation per session at a time.
    const slot = `${agent.provider}:${agent.sessionId}`;
    if (activeChats.has(slot) || activeChats.size >= MAX_ACTIVE_CHATS) return sendError(res, 429, 'busy');

    const ac = new AbortController();
    activeChats.set(slot, ac);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    res.on('close', () => {
      if (!res.writableFinished) ac.abort();
    });
    const emit = (e: ChatStreamEvent) => {
      if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(e)}\n`);
    };
    logger.debug(`chat ${agent.provider}: message for ${agent.shortId}`);
    try {
      await adapter.send({ agent, message: parsed.message, history: parsed.history, locale: parsed.locale }, emit, ac.signal);
    } catch {
      emit({ type: 'error', code: 'agent_failed' });
    } finally {
      activeChats.delete(slot);
      if (!res.writableEnded) res.end();
    }
  }

  async function handleApi(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    const origin = headerValue(req.headers.origin);
    if (!isAllowedOrigin(origin, boundPort, { allowRemote, devMode, hostHeader: req.headers.host })) {
      sendError(res, 403, 'forbidden_origin');
      return;
    }
    if (pathname === '/api/health') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, 405, 'method_not_allowed', { Allow: 'GET, HEAD' });
      sendJson(res, 200, {
        ok: true,
        name: SERVER_NAME,
        version: SERVER_VERSION,
        protocol: PROTOCOL_VERSION,
        uptimeMs: Date.now() - startedAt,
        agents: engine.size,
        providers: providers(),
      });
      return;
    }
    if (pathname === '/api/state') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, 405, 'method_not_allowed', { Allow: 'GET, HEAD' });
      sendJson(res, 200, engine.snapshot());
      return;
    }
    if (pathname === '/api/chat') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, 405, 'method_not_allowed', { Allow: 'GET, HEAD' });
      sendJson(res, 200, chatInfo());
      return;
    }
    const chatMatch = /^\/api\/chat\/([^/]+)$/.exec(pathname);
    if (chatMatch) {
      let key: string;
      try {
        key = decodeURIComponent(chatMatch[1]);
      } catch {
        return sendError(res, 404, 'not_found');
      }
      if (key.length > 300) return sendError(res, 404, 'not_found');
      return handleChat(req, res, key);
    }
    const ponteMatch = /^\/api\/ponte(?:\/([a-z]+))?$/.exec(pathname);
    if (ponteMatch) return handlePonte(req, res, ponteMatch[1] ?? '');
    const m = /^\/api\/events\/([^/]+)$/.exec(pathname);
    if (m) {
      let providerId: string;
      try {
        providerId = decodeURIComponent(m[1]);
      } catch {
        return sendError(res, 404, 'not_found');
      }
      return handleIngest(req, res, providerId);
    }
    sendError(res, 404, 'not_found');
  }

  /* ----------------------------- request handler --------------------------- */

  async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    applySecurityHeaders(res);
    if (!isAllowedHost(req.headers.host, boundPort, hostCheck)) {
      res.setHeader('Connection', 'close');
      sendError(res, 403, 'forbidden_host');
      return;
    }
    let pathname: string;
    try {
      pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    } catch {
      sendError(res, 400, 'bad_request');
      return;
    }
    if (pathname === '/api' || pathname.startsWith('/api/')) return handleApi(req, res, pathname);
    if (pathname === '/ws') {
      res.setHeader('Cache-Control', 'no-store');
      sendJson(res, 426, { error: 'upgrade_required' }, { Upgrade: 'websocket' });
      return;
    }
    return staticHandler.serve(req, res, pathname);
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch(() => {
      logger.error('unexpected error while handling a request');
      if (!res.headersSent) sendError(res, 500, 'internal_error');
      else res.destroy();
    });
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  server.on('clientError', handleClientError);

  if (opts.agentsFile) engine.restore(loadAgents(opts.agentsFile));
  const saver = opts.agentsFile ? persistAgents(engine, opts.agentsFile) : null;
  let board: LinearBoard | null = null;
  const hub = createWsHub({ engine, serverVersion: SERVER_VERSION, providers, floors: opts.floors ?? [], board: () => board?.current() ?? EMPTY_BOARD, logger });
  if (opts.linearBoard) board = startLinearBoard({ logger, onChange: (b) => hub.pushBoard(b) });

  server.on('upgrade', (req: IncomingMessage, socket, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    try {
      if (!isAllowedHost(req.headers.host, boundPort, hostCheck)) return rejectUpgrade(socket, 403, 'Forbidden');
      let pathname: string;
      try {
        pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      } catch {
        return rejectUpgrade(socket, 400, 'Bad Request');
      }
      if (pathname !== '/ws') return rejectUpgrade(socket, 404, 'Not Found');
      // Browsers always send Origin; a missing Origin means a local non-browser client.
      const origin = headerValue(req.headers.origin);
      if (!isAllowedOrigin(origin, boundPort, { allowRemote, devMode, hostHeader: req.headers.host })) {
        logger.debug('rejected a WebSocket connection from a foreign origin');
        return rejectUpgrade(socket, 403, 'Forbidden');
      }
      hub.handleUpgrade(req, socket, head);
    } catch {
      rejectUpgrade(socket, 500, 'Internal Server Error');
    }
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      server.removeListener('listening', onListening);
      hub.close();
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(requestedPort, host);
  });

  boundPort = (server.address() as AddressInfo).port;
  server.on('error', (err) => logger.error(`server error: ${err.message}`));

  const ticker = setInterval(() => {
    try {
      engine.tick();
    } catch {
      logger.warn('engine tick failed (ignored)');
    }
  }, opts.tickMs ?? 1000);
  ticker.unref();

  let closing: Promise<void> | null = null;
  const close = (): Promise<void> => {
    if (closing) return closing;
    closing = new Promise<void>((resolve) => {
      clearInterval(ticker);
      saver?.flush();
      saver?.stop();
      board?.stop();
      for (const ac of activeChats.values()) ac.abort();
      hub.close();
      server.close(() => resolve());
      server.closeAllConnections();
    });
    return closing;
  };

  const url = `http://${urlHost(host)}:${boundPort}`;
  return { port: boundPort, host, url, close, engine, chatEnabled, ponteAtiva: ponte !== null };
}

/**
 * Malformed requests get a 400. A connection that never sent a request and timed out (browsers
 * open spare "preconnect" sockets) is closed silently: a 400 written there would be read by the
 * browser as the answer to its next request on that socket and show up as "HTTP ERROR 400".
 */
export function handleClientError(err: NodeJS.ErrnoException, socket: { writable: boolean; end: (data: string) => void; destroy: () => void }): void {
  if (!socket.writable || err.code === 'ERR_HTTP_REQUEST_TIMEOUT' || err.code === 'ECONNRESET') {
    socket.destroy();
    return;
  }
  socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
}
