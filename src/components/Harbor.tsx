import { useEffect, useRef } from 'react';

// A deterministic pixel landscape. Repaint only on resize or a change of activity.
function paint(canvas: HTMLCanvasElement, working: number, asking: number) {
  const ctx = canvas.getContext('2d');
  if (!ctx || !canvas.clientWidth) return;
  const h = 120;
  const w = Math.min(1200, Math.ceil((canvas.clientWidth * h) / canvas.clientHeight));
  canvas.width = w;
  canvas.height = h;
  let seed = 73;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  function box(x: number, y: number, width: number, height: number, color: string | CanvasGradient) {
    ctx!.fillStyle = color;
    ctx!.fillRect(Math.round(x), Math.round(y), Math.round(width), Math.round(height));
  }
  function glow(x: number, y: number, radius: number, color: string) {
    const bloom = ctx!.createRadialGradient(x, y, 0, x, y, radius);
    bloom.addColorStop(0, color);
    bloom.addColorStop(1, color.slice(0, 7) + '00');
    box(x - radius, y - radius, radius * 2, radius * 2, bloom);
  }
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  ['#0d1031', '#342962', '#9360ae', '#ffa084', '#39346e', '#0c102c'].forEach((c, i) =>
    sky.addColorStop([0, 0.32, 0.56, 0.72, 0.74, 1][i]!, c),
  );
  box(0, 0, w, h, sky);
  const x = Math.round(w * 0.8);
  const moon = x - 69;
  glow(moon, 51, 68, '#ffb497aa');
  for (let i = 0; i < w * 0.4; i++) {
    const a = rand() * w,
      b = rand() * 55;
    box(a, b, 1, 1, rand() > 0.7 ? '#ffe7dc' : '#ddd6ff60');
    if (i % 23 === 0) {
      box(a - 1, b, 3, 1, '#ffeedd88');
      box(a, b - 1, 1, 3, '#ffeedd88');
    }
  }
  for (let i = -12; i <= 12; i++) {
    const r = Math.floor(Math.sqrt(150 - i * i));
    box(moon - r, 51 + i, 2 * r, 1, '#fff3cc');
  }
  for (let i = 0; i < 95; i++) box(rand() * w, 45 + rand() * 29, rand() * 52, rand() * 2, '#ffa7b23a');
  for (let layer = 0; layer < 3; layer++) {
    let rough = 0;
    for (let i = 0; i < w; i++) {
      rough = rough * 0.88 + rand() * 2 - 1;
      const y = 68 + layer * 7 + Math.sin(i * 0.042 + layer * 3) * 6 + Math.sin(i * 0.12 + layer) * 2 + rough;
      box(i, y, 1, 88 - Math.round(y), ['#715283', '#453763', '#252045'][layer]!);
      if (layer === 2 && rand() < 0.13) box(i, y, 1, 1, '#ffbf87');
    }
  }
  for (let i = 0; i < 950; i++) {
    const y = 88 + rand() * 32;
    box(rand() * w, y, 1 + rand() * 12, 1, '#b295ff26');
    box(moon + (rand() - 0.5) * (y - 78), y, rand() * 5, 1, '#ffa99920');
  }
  // The headland and pine silhouettes.
  for (let i = x - 46; i < w; i++) {
    const y = 78 + Math.sin(i * 0.22) * 2 + rand() * 2 + Math.max(0, x - i - 19) * 0.6 - Math.max(0, i - x - 22) * 0.21;
    box(i, y, 1, h, '#0e1027');
    if (i > x + 18 && rand() < 0.32) {
      const size = rand() * Math.min(47, i - x - 5) + 7;
      for (let j = 0; j < size; j++) {
        const r = Math.floor(j * (0.08 + rand() * 0.13));
        box(i - r, y - size + j, 2 * r + 1, 2, '#0e1027');
      }
    }
  }
  const lamp = asking ? '#ffbb62' : working ? '#64ffec' : '#c6baff';
  for (let i = 0; i < 39; i++) {
    const r = 4 + Math.floor(i / 13);
    box(x - r, 41 + i, r * 2, 1, '#191631');
    box(x - r, 41 + i, 3, 1, i > 11 && i < 21 ? '#d35971' : '#ffccac');
    if (i % 12 === 6) box(x, 41 + i, 1, 3, lamp);
  }
  box(x - 8, 40, 16, 2, '#12102b');
  box(x - 5, 32, 10, 8, '#16152e');
  for (let i = 0; i < 6; i++) box(x - i, 27 + i, 2 * i + 1, 1, '#101329');
  box(x, 23, 1, 5, '#101329');
  const beam = ctx.createLinearGradient(x, 0, x - 200, 0);
  beam.addColorStop(0, lamp + '75');
  beam.addColorStop(1, lamp + '00');
  for (let i = 0; i < 200; i++) box(x - i, 35 - i * 0.14, 1, 2 + i * 0.19, beam);
  glow(x, 36, 26, lamp + 'c0');
  box(x - 4, 34, 8, 5, lamp);
  box(x - 2, 35, 4, 3, '#ffffef');
  for (let i = 0; i < Math.min(working, 8); i++) {
    const a = x - 60 - i * 23,
      b = 93 + (i % 3) * 6;
    box(a - 6, b, 13, 2, '#0e1027');
    box(a - 2, b - 3, 6, 3, '#0e1027');
    box(a, b - 2, 3, 1, '#70fff8');
    glow(a, b, 7, '#64ffec88');
    box(a - 1, b + 4, 5, 1, '#70fff899');
  }
}

export function Harbor({ working, asking }: { working: number; asking: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const observer = new ResizeObserver(() => paint(canvas, working, asking));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [working, asking]);
  return <canvas ref={ref} aria-hidden="true" className="hm-harbor" />;
}
