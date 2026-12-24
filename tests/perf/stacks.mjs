// Who calls a hot function in a CPU profile: node tests/perf/stacks.mjs <file.cpuprofile> <functionName>
// Prints the caller chains weighted by that function's self time.
import { readFileSync } from 'node:fs';

const p = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const target = process.argv[3];
const byId = new Map(p.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const per = (p.endTime - p.startTime) / 1000 / p.samples.length;
const counts = new Map();
for (const s of p.samples) counts.set(s, (counts.get(s) ?? 0) + 1);
const chains = new Map();
for (const n of p.nodes) {
  if (n.callFrame.functionName !== target) continue;
  const c = counts.get(n.id) ?? 0;
  if (!c) continue;
  const chain = [];
  let id = parent.get(n.id);
  while (id && chain.length < 10) {
    const f = byId.get(id).callFrame;
    chain.push(`${f.functionName || '(anon)'}:${f.lineNumber + 1}`);
    id = parent.get(id);
  }
  const k = chain.join(' < ');
  chains.set(k, (chains.get(k) ?? 0) + c * per);
}
for (const [k, v] of [...chains].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`${Math.round(v)}ms ${k}`);
