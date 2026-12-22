/**
 * The first-person player's body: a regular office character (same style as the agents) in
 * its own color, labelled "VOCÊ"/"YOU". It is visible from the agent's eyes and during the
 * camera blends, and hidden while the camera sits inside its head.
 */
import { useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { type AgentSnapshot, OUTSIDE_COMPANY } from '../../../shared/protocol.ts';
import { useT } from '../../i18n/index.ts';
import { useOfficeStore } from '../../state/store.ts';
import { AgentSim } from '../characters/crowd.ts';
import { Character } from '../characters/Character.tsx';
import { PLAYER_COLOR, PLAYER_KEY } from './player.ts';
import { fp, playerHidden } from './runtime.ts';

export function PlayerAvatar({ shadows }: { shadows: boolean }) {
  const t = useT();
  const showLabels = useOfficeStore((s) => s.settings.showLabels);
  const name = t('fp.you');
  const agent = useMemo<AgentSnapshot>(
    () => ({
      key: PLAYER_KEY,
      provider: 'demo',
      kind: 'main',
      sessionId: 'player',
      shortId: 'you',
      name,
      color: PLAYER_COLOR,
      deskIndex: -1,
      state: 'available',
      stateSince: 0,
      createdAt: 0,
      lastEventAt: 0,
      toolCount: 0,
      errorCount: 0,
      recent: [],
      simulated: false,
      // ponytail: the player is not in the agents list, so no floor or room reads this
      squad: 'orchestrator',
      company: OUTSIDE_COMPANY,
    }),
    [name],
  );
  const sim = useMemo(() => {
    const s = new AgentSim<AgentSnapshot>(agent);
    s.appear = 1;
    s.phase = 'idle';
    s.activity = 'idle';
    return s;
  }, [agent]);

  // Runs before the character reads its pose (the crowd step uses priority -1 as well).
  useFrame((_, delta) => {
    const p = fp.player;
    sim.x = p.x;
    sim.z = p.z;
    sim.yaw = p.yaw;
    const moving = p.speed > 0.05;
    sim.walk += ((moving ? Math.min(1, p.speed / 2.4) : 0) - sim.walk) * Math.min(1, delta * 10);
    sim.walkPhase = p.walkPhase;
    sim.phase = moving ? 'walking' : 'idle';
    const hidden = playerHidden();
    sim.fade = hidden ? 0 : 1;
  }, -1);

  return <Character sim={sim} agent={agent} showLabels={showLabels} shadows={shadows} interactive={false} />;
}
