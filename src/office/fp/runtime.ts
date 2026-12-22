/**
 * Per-frame first-person state shared by the rig, the player avatar and the agent monitor
 * (mutable on purpose: read and written every frame without React re-renders).
 */
import type { AgentLook } from './agentAnchor.ts';
import { createPlayer, type PlayerState } from './player.ts';

/**
 * Camera phase. `enter`/`exit` blend between the isometric view and the player's eyes,
 * `toAgent`/`fromAgent` between the player's eyes and an agent's eyes. All take TRANSITION_S.
 */
export type FpPhase = 'off' | 'enter' | 'fp' | 'toAgent' | 'agent' | 'fromAgent' | 'exit';

export const TRANSITION_S = 0.5;

export interface FpRuntime {
  player: PlayerState;
  phase: FpPhase;
  /** Seconds into the current transition. */
  t: number;
  /** Agent whose eyes the camera uses (agent / toAgent / fromAgent). */
  agentKey: string | null;
  /** Mouse-look offset while looking through an agent (radians). */
  lookYaw: number;
  lookPitch: number;
  /** Where the viewed agent looks (its monitors or floating panel), updated by the rig each frame. */
  look: AgentLook | null;
  /** The player entered the office at least once (its avatar then stays where it was left). */
  entered: boolean;
}

export const fp: FpRuntime = {
  player: createPlayer(),
  phase: 'off',
  t: 0,
  agentKey: null,
  lookYaw: 0,
  lookPitch: 0,
  look: null,
  entered: false,
};

/** True when the player's own body should be hidden (camera inside the head). */
export function playerHidden(): boolean {
  return fp.phase === 'fp' || (fp.phase === 'off' && !fp.entered);
}

/** Smooth in-out curve for camera blends. */
export function easeInOut(t: number): number {
  const k = Math.min(1, Math.max(0, t));
  return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
}
