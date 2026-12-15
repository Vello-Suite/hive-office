/**
 * Where an agent "looks": the world transform of its monitor screen(s) when it sits at its
 * desk, or a floating panel in front of its eyes anywhere else (lounge, kitchen, walking).
 * Shared by the agent-view camera (what to look at) and AgentMonitor (where to draw).
 */
import * as THREE from 'three';
import type { AgentSnapshot } from '../../../shared/protocol.ts';
import type { AgentSim } from '../characters/crowd.ts';
import { MONITOR_BEZEL, MONITOR_DEPTH, deskMonitors } from '../furniture/workspace.ts';
import { DESKS } from '../layout.ts';

export interface ScreenAnchor {
  /** World matrix of the screen plane (plane faces its local +z, towards the viewer). */
  matrix: THREE.Matrix4;
  w: number;
  h: number;
  /** Which half of the desk's own screen canvas this monitor normally shows. */
  slot: 0 | 1;
}

export interface AgentLook {
  onDesk: boolean;
  screens: ScreenAnchor[];
  /** Point the agent-view camera looks at. */
  focus: THREE.Vector3;
}

const _m = new THREE.Matrix4();
const _r = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _y = new THREE.Vector3(0, 1, 0);

/** Head height (character root space) used when the head object is not available. */
export const FALLBACK_EYE = 1.5;
/** Floating panel size (meters) and distance in front of the eyes. */
const PANEL = { w: 0.95, h: 0.56, dist: 0.95 };

export function agentLook(sim: AgentSim<AgentSnapshot>, eye: THREE.Vector3, out?: AgentLook): AgentLook {
  const look = out ?? { onDesk: false, screens: [], focus: new THREE.Vector3() };
  const desk = sim.seatedDesk >= 0 ? DESKS[sim.seatedDesk] : undefined;
  if (desk) {
    // Order screens left → right as seen from the chair (local +x is the user's left): the main
    // summary goes on the left monitor, the log on the right one.
    const monitors = deskMonitors(desk)
      .slice()
      .sort((a, b) => b.x - a.x);
    look.onDesk = true;
    look.screens.length = monitors.length;
    look.focus.set(0, 0, 0);
    monitors.forEach((m, i) => {
      const prev = look.screens[i];
      const mat = prev?.matrix ?? new THREE.Matrix4();
      // desk frame → monitor frame → screen face (slightly in front of the real screen, facing the user)
      mat.makeTranslation(desk.x, 0, desk.z);
      mat.multiply(_r.makeRotationY(desk.yaw));
      mat.multiply(_m.makeTranslation(m.x, m.y, m.z));
      mat.multiply(_r.makeRotationY(m.ry));
      mat.multiply(_m.makeTranslation(0, 0, -(MONITOR_DEPTH / 2 + 0.004)));
      mat.multiply(_r.makeRotationY(Math.PI));
      look.screens[i] = { matrix: mat, w: m.w - MONITOR_BEZEL * 2, h: m.h - MONITOR_BEZEL * 2, slot: m.slot };
      look.focus.add(new THREE.Vector3().setFromMatrixPosition(mat));
    });
    look.focus.divideScalar(monitors.length);
    return look;
  }
  // Floating "holo" panel in front of the eyes, slightly below eye level.
  look.onDesk = false;
  const fx = Math.sin(sim.yaw);
  const fz = Math.cos(sim.yaw);
  const prev = look.screens[0];
  const mat = prev?.matrix ?? new THREE.Matrix4();
  const cx = eye.x + fx * PANEL.dist;
  const cy = eye.y - 0.12;
  const cz = eye.z + fz * PANEL.dist;
  _q.setFromAxisAngle(_y, sim.yaw + Math.PI);
  mat.compose(new THREE.Vector3(cx, cy, cz), _q, new THREE.Vector3(1, 1, 1));
  look.screens.length = 1;
  look.screens[0] = { matrix: mat, w: PANEL.w, h: PANEL.h, slot: 0 };
  look.focus.set(cx, cy, cz);
  return look;
}
