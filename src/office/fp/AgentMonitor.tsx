/**
 * "Ver como o agente": while the camera looks through an agent's eyes, its monitor shows the
 * agent's real, live state in readable text — current task, tool, file and its activity log.
 *
 * Only what the office already receives is shown (privacy rules unchanged): tool names, the
 * subagent task title, file **names** only when `shareFileNames` is on, and activity entries.
 * Never commands, prompts or file contents — the hook never sends them.
 *
 * Seated agents get the overlay on their real monitor(s) (main + log on dual desks); agents
 * anywhere else get a floating panel in front of their eyes.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { AgentSnapshot } from '../../../shared/protocol.ts';
import { activityText, formatClock } from '../../app/format.ts';
import { lookupMessage } from '../../app/messages.ts';
import { translate } from '../../i18n/index.ts';
import { useOfficeStore } from '../../state/store.ts';
import { useScene } from '../runtime.ts';
import { fp } from './runtime.ts';

const W = 1024;
const H = 600;
const REDRAW_S = 0.25;
const FILE_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const MONO = "'JetBrains Mono Variable', ui-monospace, Consolas, monospace";
const SANS = "'Space Grotesk Variable', ui-sans-serif, system-ui, sans-serif";

const STATE_COLOR: Record<AgentSnapshot['state'], string> = {
  available: '#77DD77',
  working: '#7FB8FF',
  waiting: '#FFD166',
  done: '#77DD77',
  error: '#FF6B6B',
  disconnected: '#8A918A',
  unknown: '#B8A1FF',
};

interface Panel {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  material: THREE.MeshBasicMaterial;
}

function makePanel(): Panel {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false, transparent: true, depthTest: true });
  return { canvas, ctx, texture, material };
}

/** Most recent file name (only present when the user enabled `shareFileNames`). */
export function currentFile(agent: AgentSnapshot): string | undefined {
  for (const e of agent.recent) {
    if (e.kind !== 'tool.start') continue;
    const tool = e.params?.tool;
    const detail = e.params?.detail;
    if (typeof tool === 'string' && FILE_TOOLS.has(tool) && typeof detail === 'string' && detail) return detail;
  }
  return undefined;
}

function ellipsize(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= max) lo = mid;
    else hi = mid - 1;
  }
  return `${text.slice(0, lo)}…`;
}

function frame(ctx: CanvasRenderingContext2D, agent: AgentSnapshot, title: string, floating: boolean) {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = floating ? 'rgba(10,14,12,0.88)' : '#0c100e';
  ctx.fillRect(0, 0, W, H);
  if (floating) {
    ctx.strokeStyle = agent.color;
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, W - 6, H - 6);
  }
  // title bar
  ctx.fillStyle = '#151b18';
  ctx.fillRect(0, 0, W, 64);
  ctx.fillStyle = agent.color;
  ctx.beginPath();
  ctx.arc(36, 32, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e7eae7';
  ctx.font = `600 30px ${SANS}`;
  ctx.textBaseline = 'middle';
  ctx.fillText(ellipsize(ctx, agent.name, 520), 60, 33);
  ctx.font = `500 22px ${MONO}`;
  ctx.fillStyle = '#9aa29a';
  ctx.textAlign = 'right';
  ctx.fillText(title, W - 24, 33);
  ctx.textAlign = 'left';
}

function drawSummary(p: Panel, agent: AgentSnapshot, locale: 'en' | 'pt-BR', floating: boolean, now: number, withLog: boolean) {
  const t = (k: string, params?: Record<string, string | number>) => translate(locale, k, params);
  const { ctx } = p;
  frame(ctx, agent, t('fp.monitor.title'), floating);
  // state chip
  const stateText = t(`state.${agent.state}`);
  ctx.font = `600 26px ${SANS}`;
  const sw = ctx.measureText(stateText).width + 48;
  ctx.fillStyle = `${STATE_COLOR[agent.state]}22`;
  ctx.fillRect(28, 88, sw, 46);
  ctx.fillStyle = STATE_COLOR[agent.state];
  ctx.beginPath();
  ctx.arc(48, 111, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillText(stateText, 64, 112);
  ctx.font = `400 22px ${MONO}`;
  ctx.fillStyle = '#6f776f';
  const project = [agent.projectName, agent.model].filter(Boolean).join(' · ');
  if (project) ctx.fillText(ellipsize(ctx, project, W - sw - 80), sw + 48, 112);

  const rows: [string, string][] = [
    [t('fp.monitor.task'), agent.currentTask ?? t('fp.monitor.none')],
    [t('fp.monitor.tool'), agent.state === 'working' && agent.currentTool ? agent.currentTool : t('fp.monitor.none')],
    [t('fp.monitor.file'), currentFile(agent) ?? t('fp.monitor.fileHidden')],
  ];
  let y = 172;
  for (const [label, value] of rows) {
    ctx.font = `500 20px ${MONO}`;
    ctx.fillStyle = '#6f776f';
    ctx.fillText(label.toUpperCase(), 32, y);
    ctx.font = `500 30px ${MONO}`;
    ctx.fillStyle = '#e7eae7';
    ctx.fillText(ellipsize(ctx, value, W - 64), 32, y + 36);
    y += 88;
  }
  if (withLog) drawLogLines(ctx, agent, locale, y - 8, 3, now);
  else {
    ctx.font = `400 20px ${MONO}`;
    ctx.fillStyle = '#6f776f';
    ctx.fillText(t('fp.monitor.stats', { tools: agent.toolCount, errors: agent.errorCount }), 32, H - 28);
  }
  p.texture.needsUpdate = true;
}

function drawLogLines(ctx: CanvasRenderingContext2D, agent: AgentSnapshot, locale: 'en' | 'pt-BR', top: number, max: number, now: number) {
  const t = (k: string, params?: Record<string, string | number>) => translate(locale, k, params);
  const lineH = 40;
  const entries = agent.recent.slice(0, max);
  if (!entries.length) {
    ctx.font = `400 24px ${MONO}`;
    ctx.fillStyle = '#6f776f';
    ctx.fillText(t('fp.monitor.noLog'), 32, top + 24);
    return;
  }
  entries.forEach((e, i) => {
    const y = top + i * lineH + 20;
    const fresh = now - e.ts < 4000 && i === 0;
    ctx.font = `400 22px ${MONO}`;
    ctx.fillStyle = '#6f776f';
    ctx.fillText(formatClock(e.ts), 32, y);
    ctx.fillStyle = e.level === 'error' ? '#FF6B6B' : e.level === 'warning' ? '#FFD166' : e.level === 'success' ? '#77DD77' : fresh ? '#ffffff' : '#c9cec9';
    ctx.font = `${fresh ? 600 : 400} 24px ${MONO}`;
    ctx.fillText(ellipsize(ctx, activityText(t, lookupMessage, e), W - 200), 168, y);
  });
}

function drawLog(p: Panel, agent: AgentSnapshot, locale: 'en' | 'pt-BR', floating: boolean, now: number) {
  const { ctx } = p;
  frame(ctx, agent, translate(locale, 'fp.monitor.log'), floating);
  drawLogLines(ctx, agent, locale, 92, 12, now);
  // blinking cursor
  if (Math.floor(now / 500) % 2 === 0) {
    ctx.fillStyle = agent.color;
    ctx.fillRect(32, H - 44, 16, 26);
  }
  p.texture.needsUpdate = true;
}

export function AgentMonitor() {
  const { crowd } = useScene();
  const panels = useMemo(() => [makePanel(), makePanel()], []);
  const meshes = useRef<(THREE.Mesh | null)[]>([null, null]);
  const geo = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const state = useRef({ wait: 0, key: '' as string, scale: new THREE.Matrix4() });

  useEffect(
    () => () => {
      panels.forEach((p) => {
        p.texture.dispose();
        p.material.dispose();
      });
      geo.dispose();
    },
    [panels, geo],
  );

  useFrame((_, delta) => {
    const key = fp.agentKey;
    const sim = key ? crowd.get(key) : undefined;
    const st = useOfficeStore.getState();
    const agent = key ? st.agents[key] : undefined;
    const active = !!(sim && agent && (fp.phase === 'agent' || fp.phase === 'toAgent' || fp.phase === 'fromAgent'));
    if (!active || !sim || !agent) {
      meshes.current.forEach((m) => m && (m.visible = false));
      state.current.key = '';
      return;
    }
    const s = state.current;
    const look = fp.look;
    if (!look) {
      meshes.current.forEach((m) => m && (m.visible = false));
      return;
    }
    const floating = !look.onDesk;
    meshes.current.forEach((m, i) => {
      if (!m) return;
      const screen = look.screens[i];
      m.visible = !!screen;
      if (!screen) return;
      // The floating holo panel is drawn over everything (the agent's own desk or a wall may be
      // closer than the panel); screen overlays on real monitors keep normal depth.
      const mat = m.material as THREE.MeshBasicMaterial;
      if (mat.depthTest === floating) {
        mat.depthTest = !floating;
        mat.needsUpdate = true;
      }
      m.renderOrder = floating ? 50 : 5;
      m.matrixAutoUpdate = false;
      m.matrix.copy(screen.matrix).multiply(s.scale.makeScale(screen.w, screen.h, 1));
      m.matrixWorldNeedsUpdate = true;
    });
    s.wait -= delta;
    if (s.wait > 0 && s.key === key) return;
    s.wait = REDRAW_S;
    s.key = key!;
    const now = Date.now();
    const locale = st.settings.locale;
    const dual = look.screens.length > 1;
    drawSummary(panels[0], agent, locale, floating, now, !dual);
    if (dual) drawLog(panels[1], agent, locale, floating, now);
  });

  return (
    <group name="agent-monitor">
      {panels.map((p, i) => (
        <mesh
          key={i}
          ref={(m) => {
            meshes.current[i] = m;
          }}
          geometry={geo}
          material={p.material}
          visible={false}
          renderOrder={5}
          frustumCulled={false}
        />
      ))}
    </group>
  );
}
