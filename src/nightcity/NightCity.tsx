// The City, drawn: Nightport's logo as a living scene. A periwinkle night, the moon, the lighthouse
// on its headland, and across the water a skyline where every building is a project and every
// block of floors a chat. Flat shapes and the logo's own colors; nothing glows that isn't a light.
//
// SVG, so every block is a real element: crisp at any size, hoverable, clickable, testable.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CityWork, CityWorkChat, ProviderId } from '../../electron/shared/types';
import { LOBBY, type Scene, type SceneBlock, type SceneBuilding, buildScene, labelRows, seeded } from './scene';

export type CitySelection = { kind: 'chat'; id: number } | { kind: 'project'; projectId: number } | { kind: 'memory' };

/** A chat's window light, by its model. Claude's is the logo's amber. */
export const WINDOW_LIGHT: Record<ProviderId, string> = {
  claude: '#feaf53',
  'claude-api': '#ff9486',
  codex: '#7ff0c2',
  gemini: '#9be4ff',
  ollama: '#e2c2ff',
  api: '#cfd6e4',
};

const FACADE = ['#8091f9', '#7688f1', '#8a9bfb'] as const;
const LEDGE = ['#6f81ea', '#6577e2', '#798bee'] as const;
const CAP = '#abbdff';
const PALE = '#aebdfe';
const INK = '#131217';
/** How far the beam reaches when nothing is waiting. */
const LEFT_BEAM = 240;

interface Props {
  work: CityWork;
  busy: ReadonlySet<number>;
  waiting: ReadonlySet<number>;
  /** How many things wait for my OK in all (chats, handoffs, notes). */
  approvals: number;
  /** A chat the filter leaves out: its block goes dark. */
  hidden(chat: CityWorkChat): boolean;
  selection: CitySelection | null;
  reducedMotion: boolean;
  /** Where the waterline and the moon are, as shares of the pane (0.74 down, 0.3 across by default). */
  horizonAt?: number;
  moonAt?: number;
  onSelect(sel: CitySelection | null): void;
  onHover(sel: CitySelection | null, at: { x: number; y: number } | null): void;
  onOpenChat(id: number): void;
  onOpenApprovals(): void;
}

/** The far city in the haze, and the dark slabs just behind the waterfront: atmosphere, as in the logo. */
function backdrop(width: number, horizon: number): { far: number[][]; near: number[][] } {
  const rand = seeded(4_071_977);
  const far: number[][] = [];
  for (let x = 250; x < width + 400; ) {
    const w = 26 + Math.round(rand() * 46);
    const h = Math.round(horizon * (0.1 + rand() * 0.26));
    far.push([x, horizon - h, w, h]);
    x += w + Math.round(rand() * 22);
  }
  const near: number[][] = [];
  for (let x = 280; x < width + 300; ) {
    const w = 40 + Math.round(rand() * 60);
    const h = Math.round(horizon * (0.05 + rand() * 0.12));
    near.push([x, horizon - h, w, h]);
    x += w + Math.round(rand() * 60);
  }
  return { far, near };
}

function Roof({ b, wing, main }: { b: SceneBuilding; wing: SceneBuilding['wings'][number]; main: boolean }) {
  const { x, y, w } = wing;
  const kind = main ? b.roof : 'cap';
  if (kind === 'slant') return <path d={`M${x} ${y + 0.5}V${y - 5}L${x + w} ${y - 14}V${y + 0.5}Z`} fill={PALE} />;
  if (kind === 'cap') return <rect x={x - 1.5} y={y - 5} width={w + 3} height={5.5} rx={2.5} fill={CAP} />;
  const pw = Math.round(w * 0.56);
  const px = Math.round(x + (w - pw) / 2);
  return (
    <>
      <rect x={px} y={y - 10} width={pw} height={10.5} fill={FACADE[b.tone]} />
      <rect x={px - 1.5} y={y - 14} width={pw + 3} height={4.5} rx={2} fill={CAP} />
      {kind === 'antenna' && (
        <>
          <path d={`M${x + w / 2} ${y - 14}V${y - 41}`} stroke={CAP} strokeWidth={1.6} strokeLinecap="round" />
          <circle className="nc-beacon" cx={x + w / 2} cy={y - 42} r={2.2} fill="#feaf53" />
        </>
      )}
    </>
  );
}

export default function NightCity({
  work,
  busy,
  waiting,
  approvals,
  hidden,
  selection,
  reducedMotion,
  horizonAt = 0.74,
  moonAt = 0.3,
  onSelect,
  onHover,
  onOpenChat,
  onOpenApprovals,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [pane, setPane] = useState({ width: 0, height: 0 });
  const [scroll, setScroll] = useState(0);
  const [beamAt, setBeamAt] = useState(0);
  const drag = useRef<{ x: number; scroll: number; moved: boolean } | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPane({ width: el.clientWidth, height: el.clientHeight }));
    ro.observe(el);
    setPane({ width: el.clientWidth, height: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // The clock for lit windows moves on with the data, not with every render.
  const now = useMemo(() => Date.now(), [work]);
  const scene: Scene | null = useMemo(
    () =>
      pane.width > 0 && pane.height > 0 ? buildScene(work, pane, now, { horizon: horizonAt, moon: moonAt }) : null,
    [work, pane, now, horizonAt, moonAt],
  );
  const maxScroll = scene ? Math.max(0, scene.width - pane.width) : 0;
  const sx = Math.min(scroll, maxScroll);
  const labels = useMemo(() => (scene ? labelRows(scene.buildings) : new Map()), [scene]);
  const back = useMemo(() => (scene ? backdrop(scene.width, scene.horizon) : null), [scene]);

  // With several chats waiting, the beam visits each in turn.
  const waitingBlocks = useMemo(() => {
    const out: SceneBlock[] = [];
    for (const b of scene?.buildings ?? []) for (const blk of b.blocks) if (waiting.has(blk.chat.id)) out.push(blk);
    return out;
  }, [scene, waiting]);
  useEffect(() => {
    if (waitingBlocks.length < 2 || reducedMotion) return;
    const t = window.setInterval(() => setBeamAt((i) => i + 1), 4200);
    return () => window.clearInterval(t);
  }, [waitingBlocks.length, reducedMotion]);

  if (!scene || !back) return <div ref={host} className="nc-host" />;

  const { horizon, height, size } = scene;
  const pierY = horizon;
  const pierH = 8;
  const waterY = pierY + pierH;
  const first = scene.buildings[0];
  const last = scene.buildings[scene.buildings.length - 1];
  const chosenChat = selection?.kind === 'chat' ? selection.id : null;
  const chosenProject =
    selection?.kind === 'project'
      ? selection.projectId
      : chosenChat !== null
        ? (work.chats.find((c) => c.id === chosenChat)?.projectId ?? null)
        : null;

  // The lighthouse: on its headland at the left, its lamp about a third of the way up the sky.
  const lh = { x: 118, base: waterY - 14, h: Math.min(150, Math.round(horizon * 0.3)) };
  const lamp = { x: lh.x, y: lh.base - lh.h - 9 };
  const target = waitingBlocks.length ? waitingBlocks[beamAt % waitingBlocks.length]! : null;
  const beam = target
    ? {
        angle: (Math.atan2(target.y + target.h / 2 - lamp.y, target.x + target.w / 2 - lamp.x) * 180) / Math.PI,
        length: Math.hypot(target.x + target.w / 2 - lamp.x, target.y + target.h / 2 - lamp.y) + 14,
      }
    : { angle: -5, length: Math.min(300, LEFT_BEAM) };

  // Links of the chosen chat: handoffs and side-by-side runs, drawn over the sky.
  const blockOf = new Map<number, SceneBlock>();
  for (const b of scene.buildings) for (const blk of b.blocks) blockOf.set(blk.chat.id, blk);
  const arcs =
    chosenChat === null
      ? []
      : work.links
          .filter((l) => l.from === chosenChat || l.to === chosenChat)
          .map((l) => ({ l, a: blockOf.get(l.from), b: blockOf.get(l.to) }))
          .filter((x): x is { l: (typeof work.links)[number]; a: SceneBlock; b: SceneBlock } => Boolean(x.a && x.b));

  const at = (e: React.PointerEvent | React.MouseEvent) => {
    const r = host.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  return (
    <div
      ref={host}
      className={`nc-host${reducedMotion ? ' is-still' : ''}`}
      onWheel={(e) => {
        if (!maxScroll) return;
        setScroll(
          Math.max(0, Math.min(maxScroll, sx + (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY))),
        );
      }}
    >
      <svg
        className="nc-svg"
        width={pane.width}
        height={height}
        viewBox={`0 0 ${pane.width} ${height}`}
        data-testid="city-scene"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          drag.current = { x: e.clientX, scroll: sx, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || !maxScroll) return;
          if (Math.abs(e.clientX - d.x) > 4) d.moved = true;
          if (d.moved) setScroll(Math.max(0, Math.min(maxScroll, d.scroll - (e.clientX - d.x))));
        }}
        onPointerUp={() => {
          // A click on the sky or the water lets go of what was chosen.
          window.setTimeout(() => (drag.current = null), 0);
        }}
        onClick={(e) => {
          if (drag.current?.moved) return;
          if ((e.target as Element).closest('[data-hit]')) return;
          onSelect(null);
        }}
      >
        <defs>
          <linearGradient id="nc-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#5565bd" />
            <stop offset="0.55" stopColor="#7f8ee0" />
            <stop offset="1" stopColor="#a7b3fd" />
          </linearGradient>
          <linearGradient id="nc-water" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#465692" />
            <stop offset="0.45" stopColor="#333e6c" />
            <stop offset="1" stopColor="#252a4d" />
          </linearGradient>
          <linearGradient id="nc-beam" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#f6bd6c" stopOpacity="0.95" />
            <stop offset="0.55" stopColor="#f0b470" stopOpacity="0.5" />
            <stop offset="1" stopColor="#eeb36f" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="nc-fade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity="0.9" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <mask id="nc-reflect" maskUnits="userSpaceOnUse" x={-10} y={waterY} width={scene.width + 20} height={170}>
            <rect x={-10} y={waterY} width={scene.width + 20} height={170} fill="url(#nc-fade)" />
          </mask>
        </defs>

        {/* The sky, the stars (one per note in memory) and the moon stay put. */}
        <rect width={pane.width} height={horizon + 1} fill="url(#nc-sky)" />
        <g
          className="nc-stars"
          data-hit
          data-testid="city-memory"
          role="button"
          aria-label={`Memory: ${work.memory.approved} notes every model can read`}
          onClick={() => onSelect({ kind: 'memory' })}
          onPointerMove={(e) => onHover({ kind: 'memory' }, at(e))}
          onPointerLeave={() => onHover(null, null)}
        >
          {scene.stars.map((s, i) => (
            <circle
              key={i}
              cx={Math.round(s.x * pane.width)}
              cy={Math.round(s.y * horizon * 1.3)}
              r={s.r}
              fill={s.waiting ? '#fec864' : '#eef1ff'}
              opacity={s.waiting ? 0.95 : 0.55 + (i % 5) * 0.09}
            />
          ))}
          {/* A wide, unseen target, so a star is easy to point at. */}
          {scene.stars.map((s, i) => (
            <circle
              key={`h${i}`}
              cx={Math.round(s.x * pane.width)}
              cy={Math.round(s.y * horizon * 1.3)}
              r={9}
              fill="transparent"
            />
          ))}
        </g>
        <path
          className="nc-moon"
          transform={`translate(${Math.round(pane.width * moonAt)}, ${Math.round(horizon * 0.22)})`}
          d="M-6 -27A28 28 0 1 0 27 9A22 22 0 1 1 -6 -27Z"
          fill="#b1bfff"
        />

        {/* The far city, in the haze: it drifts a little as the waterfront pans. */}
        <g transform={`translate(${-Math.round(sx * 0.25)}, 0)`} fill="#8e9df2" opacity={0.55}>
          {back.far.map(([x, y, w, h], i) => (
            <rect key={i} x={x} y={y} width={w} height={h} />
          ))}
        </g>

        <g transform={`translate(${-sx}, 0)`}>
          {/* The dark slabs just behind the waterfront, as in the logo. */}
          <g fill="#5564b0">
            {back.near.map(([x, y, w, h], i) => (
              <rect key={i} x={x} y={y} width={w} height={h} />
            ))}
          </g>

          <g id="nc-skyline">
            {scene.buildings.map((b, i) => {
              const tall = Math.max(...b.wings.map((g) => horizon - g.y));
              const mainWing = b.wings.reduce((m, g) => (g.y < m.y ? g : m), b.wings[0]!);
              return (
                <g
                  key={b.projectId}
                  className={`nc-building${chosenProject === b.projectId ? ' is-chosen' : ''}`}
                  style={{ ['--i' as string]: i, ['--rise' as string]: `${Math.min(60, 18 + tall * 0.12)}px` }}
                  data-testid={`city-project-${b.projectId}`}
                >
                  {/* The ground floor: pointing at it names the project. */}
                  <rect
                    data-hit
                    className="nc-lobby"
                    x={b.x}
                    y={horizon - LOBBY}
                    width={b.w}
                    height={LOBBY + 0.5}
                    fill={LEDGE[b.tone]}
                    onClick={() => onSelect({ kind: 'project', projectId: b.projectId })}
                    onPointerMove={(e) => onHover({ kind: 'project', projectId: b.projectId }, at(e))}
                    onPointerLeave={() => onHover(null, null)}
                  />
                  {b.wings.map((g, k) => (
                    <Roof key={k} b={b} wing={g} main={g === mainWing} />
                  ))}
                  {b.blocks.map((blk) => {
                    const id = blk.chat.id;
                    const off = hidden(blk.chat);
                    const working = busy.has(id);
                    const asks = waiting.has(id);
                    const lit = off ? 0 : working ? blk.slots.length : blk.lit;
                    return (
                      <g
                        key={id}
                        data-hit
                        className={`nc-block${chosenChat === id ? ' is-chosen' : ''}${off ? ' is-off' : ''}${
                          working ? ' is-busy' : ''
                        }${asks ? ' is-waiting' : ''}`}
                        data-testid={`city-chat-${id}`}
                        role="button"
                        aria-label={`Chat: ${blk.chat.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelect({ kind: 'chat', id });
                        }}
                        onDoubleClick={() => onOpenChat(id)}
                        onPointerMove={(e) => onHover({ kind: 'chat', id }, at(e))}
                        onPointerLeave={() => onHover(null, null)}
                      >
                        <rect
                          className="nc-face"
                          x={blk.x}
                          y={blk.y}
                          width={blk.w}
                          height={blk.h + 0.5}
                          fill={FACADE[b.tone]}
                        />
                        <rect
                          className="nc-ledge"
                          x={blk.x}
                          y={blk.y + blk.h - 1}
                          width={blk.w}
                          height={1}
                          fill={LEDGE[b.tone]}
                        />
                        {blk.slots.slice(0, lit).map(([wx, wy], k) => (
                          <rect
                            key={k}
                            className="nc-window"
                            x={wx}
                            y={wy}
                            width={size.winW}
                            height={size.winH}
                            rx={1}
                            fill={WINDOW_LIGHT[blk.chat.provider]}
                            style={working ? { animationDelay: `${(k * 137) % 1900}ms` } : undefined}
                          />
                        ))}
                        <rect
                          className="nc-outline"
                          x={blk.x + 0.75}
                          y={blk.y + 0.75}
                          width={blk.w - 1.5}
                          height={blk.h - 1.5}
                          fill="none"
                        />
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </g>

          {/* The water, with the city mirrored in it. */}
          <rect x={-10} y={waterY - 1} width={scene.width + 20} height={height - waterY + 2} fill="url(#nc-water)" />
          <g mask="url(#nc-reflect)" opacity={0.24} style={{ pointerEvents: 'none' }}>
            <use href="#nc-skyline" transform={`translate(0, ${2 * waterY - pierH}) scale(1, -1)`} />
          </g>
          <g className="nc-ripples" fill="#5762a4">
            <path d={`M${190} ${waterY + 26}q34 -7 70 0q-36 6 -70 0z`} />
            <path d={`M${168} ${waterY + 46}q46 -9 96 0q-50 8 -96 0z`} opacity={0.85} />
            <path d={`M${150} ${waterY + 70}q40 -8 84 0q-44 7 -84 0z`} opacity={0.6} />
          </g>

          {/* The pier the waterfront stands on. */}
          {first && last && (
            <rect
              x={first.x - 26}
              y={pierY}
              width={last.x + last.w - first.x + 52}
              height={pierH}
              rx={2.5}
              fill="#140f16"
            />
          )}

          {/* Names on the water, under their buildings. */}
          {scene.buildings.map((b) => {
            const l = labels.get(b.projectId);
            if (!l) return null;
            return (
              <g key={b.projectId}>
                {/* A name in the second row is tied to its building by a short line. */}
                {l.row === 1 && (
                  <path
                    d={`M${Math.round(b.x + b.w / 2) + 0.5} ${waterY + 3}V${waterY + 27}`}
                    stroke="#aab4f0"
                    strokeOpacity={0.45}
                  />
                )}
                <text
                  data-hit
                  className={`nc-name${chosenProject === b.projectId ? ' is-chosen' : ''}`}
                  x={Math.round(b.x + b.w / 2)}
                  y={waterY + 21 + l.row * 19}
                  textAnchor="middle"
                  role="button"
                  onClick={() => onSelect({ kind: 'project', projectId: b.projectId })}
                  onPointerMove={(e) => onHover({ kind: 'project', projectId: b.projectId }, at(e))}
                  onPointerLeave={() => onHover(null, null)}
                >
                  {l.text}
                </text>
              </g>
            );
          })}

          {/* The lighthouse on its headland. Its beam rests over the water, or points at what waits for me. */}
          <g
            className="nc-beam"
            style={{
              transform: `translate(${lamp.x}px, ${lamp.y}px) rotate(${beam.angle}deg) scale(${beam.length / 100}, 1)`,
            }}
          >
            <path d="M3 -2.5L100 -17V17L3 2.5Z" fill="url(#nc-beam)" />
          </g>
          <path
            d={`M-10 ${waterY + 6}V${waterY - 26}C40 ${waterY - 44} 96 ${waterY - 40} 150 ${waterY - 16}C176 ${waterY - 6} 214 ${waterY - 4} 236 ${waterY + 6}Z`}
            fill={INK}
          />
          <g fill={INK}>
            <path d={`M${lh.x - 15} ${lh.base}L${lh.x - 9} ${lh.base - lh.h}H${lh.x + 9}L${lh.x + 15} ${lh.base}Z`} />
            <rect x={lh.x - 12} y={lh.base - lh.h - 3} width={24} height={4} rx={1.5} />
            <path d={`M${lh.x - 11} ${lamp.y - 9}L${lh.x} ${lamp.y - 19}L${lh.x + 11} ${lamp.y - 9}Z`} />
            <rect x={lh.x - 8.5} y={lamp.y - 10} width={17} height={2.5} />
          </g>
          <rect
            className={`nc-lamp${approvals > 0 ? ' is-calling' : ''}`}
            x={lh.x - 6.5}
            y={lamp.y - 7.5}
            width={13}
            height={13}
            rx={1.5}
            fill="#fec864"
          />
          <rect x={lh.x - 3} y={lh.base - 15} width={6} height={15} rx={3} fill="#465692" opacity={0.9} />

          {arcs.map(({ l, a, b }) => {
            const x1 = a.x + a.w / 2;
            const x2 = b.x + b.w / 2;
            const y1 = a.y + a.h / 2;
            const y2 = b.y + b.h / 2;
            // Two chats in one building are joined by a bracket at its side; otherwise by an arc over the sky.
            const d =
              Math.abs(x2 - x1) < 40
                ? `M${a.x + a.w + 3} ${y1}C${a.x + a.w + 30} ${y1} ${b.x + b.w + 30} ${y2} ${b.x + b.w + 3} ${y2}`
                : `M${x1} ${a.y - 2}Q${(x1 + x2) / 2} ${Math.min(a.y, b.y) - 46 - Math.abs(x2 - x1) * 0.14} ${x2} ${b.y - 2}`;
            return <path key={`${l.kind}-${l.from}-${l.to}`} className={`nc-link is-${l.kind}`} d={d} fill="none" />;
          })}
        </g>
      </svg>

      {approvals > 0 && (
        <button
          type="button"
          className="nc-calling"
          style={{ left: Math.max(12, lh.x - sx - 78), top: lamp.y - 62 }}
          onClick={onOpenApprovals}
          data-testid="city-waiting"
        >
          {approvals} waiting for your OK
        </button>
      )}
    </div>
  );
}
