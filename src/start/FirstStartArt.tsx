import { useEffect, useRef } from 'react';

export type FirstStartMood = 'welcome' | 'ai' | 'ready';

/**
 * Deterministic pixel-art harbor and lighthouse scene for the 2.0 first-start right column.
 * Static (no endless animation), matching the approved d-welcome, d-ai, and d-ready pictures.
 */
function paintScene(canvas: HTMLCanvasElement, mood: FirstStartMood): void {
  const ctx = canvas.getContext('2d');
  if (!ctx || !canvas.clientWidth || !canvas.clientHeight) return;
  const h = 150;
  const w = Math.max(120, Math.min(260, Math.round((canvas.clientWidth * h) / canvas.clientHeight)));
  canvas.width = w;
  canvas.height = h;

  let seed = 73;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const box = (x: number, y: number, width: number, height: number, color: string | CanvasGradient) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(width), Math.round(height));
  };
  const glow = (x: number, y: number, radius: number, color: string) => {
    const bloom = ctx.createRadialGradient(x, y, 0, x, y, radius);
    bloom.addColorStop(0, color);
    bloom.addColorStop(1, `${color.slice(0, 7)}00`);
    box(x - radius, y - radius, radius * 2, radius * 2, bloom);
  };

  const sky = ctx.createLinearGradient(0, 0, 0, h);
  ['#0d1031', '#31265d', '#8c5ba8', '#fca287', '#353168', '#0b0e28'].forEach((c, i) =>
    sky.addColorStop([0, 0.34, 0.56, 0.72, 0.74, 1][i]!, c),
  );
  box(0, 0, w, h, sky);

  const x = Math.round(w * 0.74);
  const moonX = Math.round(w * 0.32);
  const moonY = Math.round(h * 0.56);
  glow(moonX, moonY, 54, '#ffb497aa');

  // Stars
  for (let i = 0; i < Math.round(w * 0.45); i++) {
    const sx = rand() * w;
    const sy = rand() * (h * 0.48);
    box(sx, sy, 1, 1, rand() > 0.7 ? '#ffe7dc' : '#ddd6ff66');
    if (i % 19 === 0) {
      box(sx - 1, sy, 3, 1, '#ffeedd88');
      box(sx, sy - 1, 1, 3, '#ffeedd88');
    }
  }

  // Moon disc
  const mr = 14;
  for (let i = -mr; i <= mr; i++) {
    const r = Math.floor(Math.sqrt(mr * mr - i * i));
    box(moonX - r, moonY + i, 2 * r, 1, '#fff3cc');
  }

  // Clouds
  for (let i = 0; i < 60; i++) {
    box(rand() * w, h * 0.38 + rand() * 34, rand() * 44, rand() * 2, '#ffa7b238');
  }

  // Horizon hills
  const waterY = Math.round(h * 0.74);
  for (let layer = 0; layer < 3; layer++) {
    let rough = 0;
    for (let i = 0; i < w; i++) {
      rough = rough * 0.88 + rand() * 2 - 1;
      const y = waterY - 14 + layer * 5 + Math.sin(i * 0.045 + layer * 3) * 5 + Math.sin(i * 0.13 + layer) * 2 + rough;
      box(i, y, 1, waterY - Math.round(y), ['#715283', '#453763', '#252045'][layer]!);
      if (layer === 2 && rand() < 0.1) box(i, y, 1, 1, '#ffbf87');
    }
  }

  // Water shimmer
  for (let i = 0; i < 750; i++) {
    const wy = waterY + rand() * (h - waterY);
    box(rand() * w, wy, 1 + rand() * 14, 1, '#b295ff26');
    box(moonX + (rand() - 0.5) * (wy - waterY + 12), wy, rand() * 6, 1, '#ffa99928');
  }

  // Headland and trees on the right
  for (let i = x - 34; i < w; i++) {
    const y =
      waterY - 6 + Math.sin(i * 0.22) * 2 + rand() * 2 + Math.max(0, x - i - 14) * 0.65 - Math.max(0, i - x - 18) * 0.2;
    box(i, y, 1, h - y, '#0e1027');
    if (i > x + 14 && rand() < 0.35) {
      const size = rand() * Math.min(40, i - x - 4) + 7;
      for (let j = 0; j < size; j++) {
        const r = Math.floor(j * (0.08 + rand() * 0.12));
        box(i - r, y - size + j, 2 * r + 1, 2, '#0e1027');
      }
    }
  }

  const lamp = mood === 'welcome' ? '#c6baff' : '#64ffec';
  const baseY = waterY - 4;
  // Lighthouse tower
  for (let i = 0; i < 42; i++) {
    const r = 4 + Math.floor(i / 14);
    box(x - r, baseY - 42 + i, r * 2, 1, '#191631');
    box(x - r, baseY - 42 + i, 3, 1, i > 12 && i < 22 ? '#d35971' : '#ffccac');
    if (i % 12 === 6) box(x, baseY - 42 + i, 1, 3, lamp);
  }
  box(x - 8, baseY - 43, 16, 2, '#12102b');
  box(x - 5, baseY - 51, 10, 8, '#16152e');
  for (let i = 0; i < 6; i++) box(x - i, baseY - 56 + i, 2 * i + 1, 1, '#101329');
  box(x, baseY - 60, 1, 5, '#101329');

  // Beam
  const beam = ctx.createLinearGradient(x, 0, Math.max(0, x - 160), 0);
  beam.addColorStop(0, `${lamp}75`);
  beam.addColorStop(1, `${lamp}00`);
  for (let i = 0; i < Math.min(x, 160); i++) {
    box(x - i, baseY - 48 - i * 0.12, 1, 2 + i * 0.18, beam);
  }
  glow(x, baseY - 47, 26, `${lamp}c0`);
  box(x - 4, baseY - 49, 8, 5, lamp);
  box(x - 2, baseY - 48, 4, 3, '#ffffef');

  // Small lit boats on the water once choosing an AI / ready
  const boats = mood === 'welcome' ? 0 : mood === 'ai' ? 2 : 3;
  for (let i = 0; i < boats; i++) {
    const bx = x - 44 - i * 24;
    const by = waterY + 8 + (i % 3) * 7;
    box(bx - 6, by, 13, 2, '#0e1027');
    box(bx - 2, by - 3, 6, 3, '#0e1027');
    box(bx, by - 2, 3, 1, '#70fff8');
    glow(bx, by, 7, '#64ffec88');
    box(bx - 1, by + 4, 5, 1, '#70fff899');
  }
}

export function FirstStartArt({ mood }: { mood: FirstStartMood }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    paintScene(canvas, mood);
    const observer = new ResizeObserver(() => paintScene(canvas, mood));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [mood]);
  return <canvas ref={ref} aria-hidden="true" className="fs-art-canvas" />;
}
