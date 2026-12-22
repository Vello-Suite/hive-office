/**
 * "PRÓXIMAS VERSÕES" board on the left wall (between the door and the lounge window): the
 * roadmap ideas from ../roadmap.ts, drawn in the current language. Readable from the isometric
 * view and up close in first person. Ideas, not promises — the board says so.
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { translate } from '../../i18n/index.ts';
import { useOfficeStore, type Locale } from '../../state/store.ts';
import { LEFT_WALL, PLACES } from '../layout.ts';
import { plannedMaps } from '../maps/index.ts';
import { BRAND, PALETTE } from '../materials.ts';
import { ROADMAP } from '../roadmap.ts';
import { canvasTexture, MONO, SANS } from '../textures.ts';

const TEX_W = 1024;
const TEX_H = 704;

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxW && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** Board text for a locale (exported for tests). */
export function roadmapLines(locale: Locale): { text: string; credit?: string }[] {
  const t = (k: string, p?: Record<string, string>) => translate(locale, k, p);
  const maps = plannedMaps()
    .map((m) => t(m.nameKey))
    .join(' · ');
  return ROADMAP.map((item) => ({
    text: t(item.key, { maps }),
    credit: item.credit ? t('roadmap.credit', { who: `@${item.credit}` }) : undefined,
  }));
}

function roadmapTexture(locale: Locale): THREE.CanvasTexture {
  return canvasTexture(
    `roadmap-${locale}`,
    TEX_W,
    TEX_H,
    (ctx, w, h) => {
      ctx.fillStyle = '#1b201d';
      ctx.fillRect(0, 0, w, h);
      // header band
      ctx.fillStyle = BRAND;
      ctx.fillRect(0, 0, w, 10);
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.font = `700 66px ${SANS}`;
      ctx.fillStyle = BRAND;
      ctx.fillText(translate(locale, 'roadmap.title'), 56, 104);
      ctx.font = `500 26px ${MONO}`;
      ctx.fillStyle = '#9aa29a';
      ctx.fillText(translate(locale, 'roadmap.subtitle'), 58, 148);

      let y = 222;
      for (const line of roadmapLines(locale)) {
        // empty checkbox
        ctx.strokeStyle = '#cfd6cf';
        ctx.lineWidth = 4;
        ctx.strokeRect(60, y - 30, 32, 32);
        ctx.font = `600 38px ${SANS}`;
        ctx.fillStyle = '#eef1ee';
        const rows = wrap(ctx, line.text, w - 180);
        rows.forEach((r, i) => ctx.fillText(r, 116, y + i * 46));
        y += rows.length * 46;
        if (line.credit) {
          ctx.font = `500 26px ${MONO}`;
          ctx.fillStyle = PALETTE.mustard;
          ctx.fillText(line.credit, 118, y - 6);
          y += 30;
        }
        y += 34;
      }
      ctx.font = `500 24px ${MONO}`;
      ctx.fillStyle = '#7d857d';
      ctx.textAlign = 'right';
      ctx.fillText('github.com/vitormenoli/agent-office-3d', w - 48, h - 34);
    },
    { text: true, anisotropy: 8 },
  );
}

export function RoadmapBoard() {
  const locale = useOfficeStore((s) => s.settings.locale);
  const b = PLACES.roadmapBoard;
  const mats = useMemo(
    () => ({
      face: new THREE.MeshStandardMaterial({ map: roadmapTexture(locale), roughness: 0.8 }),
      frame: new THREE.MeshStandardMaterial({ color: PALETTE.walnut, roughness: 0.6 }),
    }),
    [locale],
  );
  useEffect(
    () => () => {
      mats.face.dispose();
      mats.frame.dispose();
    },
    [mats],
  );
  const x = LEFT_WALL.x;
  return (
    <group name="roadmap-board" position={[x, b.y, b.z]}>
      <mesh position={[0.02, 0, 0]} material={mats.frame} castShadow={false} receiveShadow>
        <boxGeometry args={[0.04, b.h + 0.08, b.w + 0.08]} />
      </mesh>
      <mesh position={[0.042, 0, 0]} rotation={[0, Math.PI / 2, 0]} material={mats.face} receiveShadow>
        <planeGeometry args={[b.w, b.h]} />
      </mesh>
    </group>
  );
}
