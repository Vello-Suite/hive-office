/**
 * Wall-mounted textured decor: the "Agent Office 3D" logo panel, posters, the meeting room TV
 * and a wall clock showing the real local time.
 */
import { useEffect, useMemo, useRef } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { LEFT_WALL, PLACES } from '../layout.ts';
import { PALETTE } from '../materials.ts';
import { BOARD_TEX, boardTexture, clockFaceTexture, logoTexture, posterTexture, tvTexture } from '../textures.ts';
import { useOfficeStore } from '../../state/store.ts';
import { useT } from '../../i18n/index.ts';
import { SQUAD_PERSONA, boardBySquad } from '../../app/hive/floors.ts';
import { POSTERS } from './zones.ts';

/** Board center height: the panel is taller than the logo it replaces, so it sits a bit higher. */
const BOARD_Y = 2.05;

export function WallDecor({ glow }: { glow: number }) {
  const mats = useMemo(() => {
    const logo = new THREE.MeshBasicMaterial({ map: logoTexture(), toneMapped: false, transparent: true });
    logo.color.setScalar(glow > 1 ? 1.55 : 1);
    const tv = new THREE.MeshBasicMaterial({ map: tvTexture(), toneMapped: false });
    tv.color.setScalar(glow > 1 ? 1.25 : 1);
    const posters = POSTERS.map((p) => new THREE.MeshStandardMaterial({ map: posterTexture(p.variant), roughness: 0.75 }));
    const face = new THREE.MeshStandardMaterial({ map: clockFaceTexture(), roughness: 0.5, transparent: true });
    const hand = new THREE.MeshStandardMaterial({ color: PALETTE.graphite, roughness: 0.5 });
    const second = new THREE.MeshStandardMaterial({ color: PALETTE.terracotta, roughness: 0.5 });
    return { logo, tv, posters, face, hand, second };
  }, [glow]);

  useEffect(
    () => () => {
      mats.logo.dispose();
      mats.tv.dispose();
      mats.posters.forEach((m) => m.dispose());
      mats.face.dispose();
      mats.hand.dispose();
      mats.second.dispose();
    },
    [mats],
  );

  // Live mode with the Linear board on: the logo panel becomes the board of every squad; clicking it
  // opens the full list. No key or a Linear failure is written on the board, never an empty one.
  const t = useT();
  const board = useOfficeStore((s) => s.connection.board);
  const setBoardOpen = useOfficeStore((s) => s.setBoardOpen);
  const boardMat = useMemo(() => {
    if (!board || board.status === 'off') return null;
    const issues = boardBySquad(board).flatMap((g) => g.issues.map((i) => ({ id: i.id, title: `${SQUAD_PERSONA[g.squad]} · ${i.title}` })));
    const empty = board.status === 'no-key' ? t('hive.board.noKey') : board.status === 'error' && !issues.length ? t('hive.board.error') : t('hive.board.empty');
    const m = new THREE.MeshBasicMaterial({ map: boardTexture(board.status === 'error' ? `${t('hive.board.label')} · ${t('hive.board.stale')}` : t('hive.board.label'), issues, empty), toneMapped: false });
    m.color.setScalar(glow > 1 ? 1.25 : 1);
    return m;
  }, [board, glow, t]);
  useEffect(
    () => () => {
      boardMat?.map?.dispose();
      boardMat?.dispose();
    },
    [boardMat],
  );
  const openBoard = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 6) return;
    e.stopPropagation();
    setBoardOpen(true);
  };
  const pointer = (on: boolean) => () => {
    document.body.style.cursor = on ? 'pointer' : '';
  };

  const hourRef = useRef<THREE.Group>(null);
  const minRef = useRef<THREE.Group>(null);
  const secRef = useRef<THREE.Group>(null);
  const lastSec = useRef(-1);

  useFrame(() => {
    const now = new Date();
    const s = now.getSeconds();
    if (s === lastSec.current) return;
    lastSec.current = s;
    const m = now.getMinutes() + s / 60;
    const h = (now.getHours() % 12) + m / 60;
    // The clock faces +x; hands rotate around the x axis (clockwise as seen from the room).
    if (hourRef.current) hourRef.current.rotation.x = -(h / 12) * Math.PI * 2;
    if (minRef.current) minRef.current.rotation.x = -(m / 60) * Math.PI * 2;
    if (secRef.current) secRef.current.rotation.x = -(s / 60) * Math.PI * 2;
  });

  const lg = PLACES.logo;
  const wallX = LEFT_WALL.x;
  const clock = PLACES.clock;

  return (
    <group name="wall-decor">
      {boardMat ? (
        <mesh
          position={[lg.x, BOARD_Y, -9 + 0.052]}
          material={boardMat}
          onClick={openBoard}
          onPointerOver={pointer(true)}
          onPointerOut={pointer(false)}
        >
          <planeGeometry args={[lg.w, lg.w * (BOARD_TEX.h / BOARD_TEX.w)]} />
        </mesh>
      ) : (
        <mesh position={[lg.x, lg.y, -9 + 0.052]} material={mats.logo}>
          <planeGeometry args={[lg.w, lg.w * (392 / 1280)]} />
        </mesh>
      )}
      {POSTERS.map((p, i) =>
        p.wall === 'back' ? (
          <mesh key={i} position={[p.u, p.y, -9 + 0.032]} material={mats.posters[i]} receiveShadow>
            <planeGeometry args={[p.w, p.h]} />
          </mesh>
        ) : (
          <mesh key={i} position={[wallX + 0.032, p.y, p.u]} rotation={[0, Math.PI / 2, 0]} material={mats.posters[i]} receiveShadow>
            <planeGeometry args={[p.w, p.h]} />
          </mesh>
        ),
      )}
      <mesh
        position={[wallX + 0.058, PLACES.tv.y, PLACES.tv.z]}
        rotation={[0, Math.PI / 2, 0]}
        material={mats.tv}
      >
        <planeGeometry args={[PLACES.tv.w, PLACES.tv.h]} />
      </mesh>
      <group position={[wallX + 0.052, clock.y, clock.z]}>
        <mesh rotation={[0, Math.PI / 2, 0]} material={mats.face}>
          <circleGeometry args={[0.25, 32]} />
        </mesh>
        <group ref={hourRef} position={[0.006, 0, 0]}>
          <mesh position={[0, 0.06, 0]} material={mats.hand}>
            <boxGeometry args={[0.008, 0.13, 0.022]} />
          </mesh>
        </group>
        <group ref={minRef} position={[0.01, 0, 0]}>
          <mesh position={[0, 0.09, 0]} material={mats.hand}>
            <boxGeometry args={[0.008, 0.19, 0.014]} />
          </mesh>
        </group>
        <group ref={secRef} position={[0.014, 0, 0]}>
          <mesh position={[0, 0.08, 0]} material={mats.second}>
            <boxGeometry args={[0.006, 0.2, 0.006]} />
          </mesh>
        </group>
      </group>
    </group>
  );
}
