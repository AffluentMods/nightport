import hashlib, json, re, statistics as st, sys
from pathlib import Path

# Proposals for this exercise, not limits from a standard. Agree your own before the event.
LIMIT = dict(mean=6.0, p95=10.0, max_silence=10.0, drift=2.0, lost_run=5)
TALK = """Good evening and welcome to the Harbour Street open meeting . My name is Ines Okafor and I chair the garden group .
Tonight we have three short items and then your questions . First the opening hours . From the ninth of March the garden opens
at 7:30 in the morning and closes at 18:00 . Please do not use the north gate because the path there is not safe . | The second
item is the budget . We raised 4,250 pounds last year and we spent 3,900 of it on soil tools and the new water tank . The tank
holds 900 litres which is enough for about two dry weeks . If you want to help with the tank speak to Tomasz Lindqvist after
the meeting . | The third item is the seed library . You can borrow up to fifteen packets at a time and you do not need to be a
member . Bring back what you can in autumn . Nobody will be charged if a crop fails . Children are welcome but they must not
open the blue cupboard since it holds the pruning knives . | Before questions one safety note . If the alarm sounds leave by
the east door and meet at the bus shelter . Do not go back for your coat . Thank you all for coming and now I will take the
first question from the front row ."""
# What a viewer must not get wrong. A person writes this list from the running order.
FACTS = [("chair", "Ines Okafor"), ("opens", "7:30"), ("closes", "18:00"), ("north gate", "do not use the north gate"),
         ("raised", "4,250"), ("spent", "3,900"), ("tank", "900 litres"), ("contact", "Tomasz Lindqvist"), ("packets", "fifteen"),
         ("no membership", "do not need to be a member"), ("cupboard", "must not open the blue cupboard"),
         ("exit", "east door"), ("coat", "do not go back")]

def words(t): return [w for w in (re.sub(r"[^\w:,']", "", x).strip(",:'").lower() for x in t.split()) if w]
def rows(p): return [l.split("\t") for l in Path(p).read_text("utf-8").splitlines() if l.strip()]
def pct(v, q): v = sorted(v); return v[min(len(v) - 1, int(q * len(v)))]

def talk():
    """(end time, spoken word) at 160 words a minute, with a 2 second pause at each |."""
    t, out = 1.0, []
    for w in TALK.split():
        if w == "|": t += 2
        elif w == ".": out[-1][1] += "."; t += .2
        else: t += 60 / 160; out.append([round(t, 2), w])
    return out

def feed(delay, size, swap=(), fix=()):
    """Cut the talk into lines and show each one `delay` seconds after its last word. swap: wrong words; fix: corrected on air."""
    sp, ev, i = talk(), [], 0
    while i < len(sp):
        n = next((k + 1 for k in range(size) if i + k + 1 >= len(sp) or sp[i + k][1].endswith(".")), size)
        part = sp[i:i + n]; text = " ".join(w for _, w in part); i += n
        at = max(part[-1][0] + delay + (len(ev) * 7 % 5 - 2) * .25, ev[-1][0] + .3 if ev else 0)
        ev.append([at, text])
        for a, b in swap:
            if a in ev[-1][1]:
                ev[-1][1] = ev[-1][1].replace(a, b)
                if a in fix: ev.append([at + .2, "-- " + a])
    return sorted(ev, key=lambda e: e[0])

def save(p, ev): Path(p).write_text("".join(f"{a:.2f}\t{n}\t{t}\n" for n, (a, t) in enumerate(ev, 1)), "utf-8")

WRONG = (("Ines Okafor", "Agnes Oak for"), ("7:30", "7:13"), ("Tomasz Lindqvist", "Thomas Lynn quist"), ("fifteen", "fifty"))
def make(d):
    d = Path(d); d.mkdir(parents=True, exist_ok=False)
    Path(d, "speech.tsv").write_text("".join(f"{a}\t{w}\n" for a, w in talk()), "utf-8")
    Path(d, "facts.json").write_text(json.dumps(FACTS, indent=1), "utf-8")
    save(d / "human.tsv", feed(4.0, 8, [("three short items", "three items")]))
    save(d / "automatic.tsv", feed(2.0, 6, WRONG))
    save(d / "hybrid.tsv", feed(4.5, 7, WRONG, [a for a, _ in WRONG]))

def align(ref, hyp):
    """Word alignment with the fewest changes. Returns (ref index or None, hyp index or None) pairs."""
    n, m = len(ref), len(hyp); D = [list(range(m + 1))] + [[i] + [0] * m for i in range(1, n + 1)]
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            D[i][j] = min(D[i-1][j-1] + (ref[i-1] != hyp[j-1]), D[i-1][j] + 1, D[i][j-1] + 1)
    i, j, out = n, m, []
    while i or j:
        if i and j and D[i][j] == D[i-1][j-1] + (ref[i-1] != hyp[j-1]): i -= 1; j -= 1; out.append((i, j))
        elif i and D[i][j] == D[i-1][j] + 1: i -= 1; out.append((i, None))
        else: j -= 1; out.append((None, j))
    return out[::-1]

def load(d, name):
    """Drop true retries (same number, same text); report numbers that clash or go backwards."""
    ev, seen, bad, beats, last = [], {}, [], 0, 0
    for r in rows(Path(d, name + ".tsv")):
        at, n, text = float(r[0]), int(r[1]), (r[2] if len(r) > 2 else "").strip()
        if not text: beats += 1; continue
        if n in seen:
            if seen[n] != text: bad.append(f"number {n} came twice with different text")
            continue
        if n < last: bad.append(f"number {n} arrived after {last}")
        seen[n] = text; last = max(last, n); ev.append((at, n, text))
    return ev, bad, beats

def measure(d, name, hold=0.0):
    sp = [(float(a), w) for a, w in rows(Path(d, "speech.tsv"))]; facts = json.loads(Path(d, "facts.json").read_text("utf-8"))
    ref = [words(w)[0] for _, w in sp]; ev, bad, beats = load(d, name)
    ev = [(at - hold, n, t) for at, n, t in ev]   # picture and sound held back by `hold` seconds
    main = [(at, w) for at, _, t in ev if not t.startswith("-- ") for w in words(t)]
    fixes = [(at, words(t[3:])) for at, _, t in ev if t.startswith("-- ")]
    pairs = align(ref, [w for _, w in main]); right = {i: j for i, j in pairs if i is not None and j is not None and ref[i] == main[j][1]}
    S = sum(i is not None and j is not None and ref[i] != main[j][1] for i, j in pairs)
    lost = {i for i, j in pairs if j is None}; I = sum(i is None for i, _ in pairs)
    delay = [(sp[i][0], main[j][0] - sp[i][0]) for i, j in sorted(right.items())]; v = [x for _, x in delay] or [0.0]
    third = max(1, len(v) // 3); drift = st.mean(v[-third:]) - st.mean(v[:third])
    # Silence: seconds without new text while words are being spoken (a pause by the speaker does not count).
    shown = [sp[0][0] + min(LIMIT["mean"], max(0, st.median(v)))] + [e[0] for e in ev]; gaps = []
    for a, b in zip(shown, shown[1:] + [sp[-1][0]]):
        spoken = [t for t, _ in sp if a < t <= b]; pause = sum(y - x - 1 for x, y in zip(spoken, spoken[1:]) if y - x > 1)
        if spoken: gaps.append((min(b, spoken[-1]) - a - pause, a, b))
    runs, run = [], []
    for i in range(len(ref) + 1):
        if i in lost: run.append(i)
        else:
            if len(run) >= LIMIT["lost_run"]: runs.append((sp[run[0]][0], sp[run[-1]][0], len(run)))
            run = []
    wrong, repaired = [], []
    for label, phrase in facts:
        p = words(phrase); k = next(i for i in range(len(ref)) if ref[i:i + len(p)] == p)
        js = [right.get(i) for i in range(k, k + len(p))]
        if None not in js and js == list(range(js[0], js[0] + len(p))): continue
        fix = [at for at, f in fixes if at > sp[k][0] and any(f[x:x + len(p)] == p for x in range(len(f)))]
        (repaired if fix else wrong).append(label)
    gap = max(gaps) if gaps else (0, 0, 0)
    r = dict(words=len(ref), wer=100 * (S + len(lost) + I) / len(ref), mean=st.mean(v), median=st.median(v), p95=pct(v, .95), max=max(v),
             min=min(v), drift=drift, silence=gap, lost=runs, wrong=wrong, repaired=repaired, beats=beats, bad=bad)
    look = list(bad)
    if r["mean"] > LIMIT["mean"]: look.append("average delay")
    if r["p95"] > LIMIT["p95"]: look.append("slowest captions")
    if r["min"] < -0.5: look.append("captions before the words: check the clock or the hold")
    if abs(drift) > LIMIT["drift"]: look.append("delay changes over time")
    if gap[0] > LIMIT["max_silence"]: look.append("no new text while someone speaks")
    if runs: look.append("words lost for good")
    if wrong: look.append("facts wrong and not corrected: " + ", ".join(wrong))
    r["look"] = look; return r

def show(name, r):
    print(f"{name}: {'LOOK' if r['look'] else 'ok'}\n  word error rate {r['wer']:.1f}% of {r['words']} words"
          f"\n  delay mean {r['mean']:.1f}  median {r['median']:.1f}  p95 {r['p95']:.1f}  max {r['max']:.1f} s, change {r['drift']:+.1f} s"
          f"\n  longest silence {r['silence'][0]:.1f} s from {r['silence'][1]:.0f} s, heartbeats {r['beats']}"
          f"\n  facts corrected on air: {', '.join(r['repaired']) or 'none'}; still wrong: {', '.join(r['wrong']) or 'none'}")
    for a, b, n in r["lost"]: print(f"  lost: {n} words spoken from {a:.0f} to {b:.0f} s")
    for x in r["look"]: print("  LOOK:", x)

def stamp(s): ms = max(0, round(s * 1000)); return f"{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02}.{ms%1000:03}"
def publish(d, name):
    """Raw log stays as it is. Fixes: seq<TAB>old<TAB>new, or +seconds<TAB>seconds<TAB>words for a stretch that was lost."""
    ev, bad, _ = load(d, name)
    if bad: sys.exit("sort out the raw log first: " + "; ".join(bad))
    sp = [(float(a), w) for a, w in rows(Path(d, "speech.tsv"))]; main = [[at, n, t] for at, n, t in ev if not t.startswith("-- ")]
    r = measure(d, name); ref = [words(w)[0] for _, w in sp]; hyp = [(k, w) for k, e in enumerate(main) for w in words(e[2])]
    first = {}
    for i, j in align(ref, [w for _, w in hyp]):
        if i is not None and j is not None and ref[i] == hyp[j][1]: first.setdefault(hyp[j][0], sp[i][0])
    start = st.median(main[k][0] - t for k, t in first.items())   # shown time minus first word
    cues = [[at - start, n, t] for at, n, t in main]; by = {n: c for c, (_, n, _) in zip(cues, main)}
    f = Path(d, name + ".fixes.tsv")
    for a, old, new in (rows(f) if f.exists() else []):
        if a.startswith("+"): cues.append([float(a[1:]), 0, new, float(old)]); continue
        c = by.get(int(a))
        if not c or c[2].count(old) != 1: sys.exit(f"fix for line {a}: '{old}' is not there exactly once")
        c[2] = c[2].replace(old, new)
    cues.sort(key=lambda c: c[0]); out = ["WEBVTT", ""]
    for c, nxt in zip(cues, cues[1:] + [[1e9]]):
        end = min(nxt[0], c[3] if len(c) > 3 else c[0] + 5); text = c[2].replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        out += [f"{stamp(c[0])} --> {stamp(max(end, c[0] + .5))}", text, ""]
    Path(d, name + ".vtt").write_text("\n".join(out), "utf-8")
    text = words(" ".join(c[2] for c in cues)); left = [l for l, p in json.loads(Path(d, "facts.json").read_text("utf-8")) if " ".join(words(p)) not in " ".join(text)]
    off = max(abs(main[k][0] - start - t) for k, t in first.items())
    print(f"{name}.vtt: {len(cues)} cues, moved {start:.1f} s earlier, worst start error {off:.1f} s, facts still wrong: {', '.join(left) or 'none'}")
    for a, b, n in r["lost"]:
        if not any(len(c) > 3 and c[0] <= b and c[3] >= a for c in cues): print(f"  not filled: {a:.0f} to {b:.0f} s"); left.append("gap")
    if off > 3: print("  cue times need work by hand"); left.append("times")
    return left, off

def sha(p): return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def approve(d, name, who): Path(d, name + ".approved").write_text(f"{sha(Path(d, name + '.vtt'))}\t{who}\n", "utf-8")
def verify(d, name):
    p = Path(d, name + ".approved"); return p.exists() and p.read_text("utf-8").split("\t")[0] == sha(Path(d, name + ".vtt"))

def selftest(d):
    d = Path(d, "selftest")   # its own folder, so your work in DIR is left alone

    make(d); H = [[float(a), int(n), t] for a, n, t in rows(d / "human.tsv")]; ok = True
    def put(name, ev): Path(d, name + ".tsv").write_text("".join(f"{a:.2f}\t{n}\t{t}\n" for a, n, t in ev), "utf-8")
    def case(name, want, ev=None, hold=0.0):
        nonlocal ok
        if ev is not None: put(name, ev)
        look = measure(d, name, hold)["look"]; good = (want in " | ".join(look)) if want else not look; ok &= good
        print(f"{'as expected' if good else 'MISSED':12}{name:16}{'; '.join(look) or 'nothing to report'}")
    swap = lambda a, b: [[t, n, x.replace(a, b)] for t, n, x in H]
    case("human", ""); case("hybrid", ""); case("automatic", "facts wrong"); case("hybrid", "", hold=3.0)
    case("retry", "", H[:9] + [[H[8][0] + .4, H[8][1], H[8][2]]] + H[9:])
    case("lost-not", "north gate", swap("not use the north", "use the north"))
    case("outage", "no new text", [e if not 40 < e[0] < 60 else [e[0], e[1], ""] for e in H])
    case("late-burst", "slowest captions", [[max(t, 60.0 + n / 100) if 40 < t < 60 else t, n, x] for t, n, x in H])
    case("falling-behind", "delay changes", [[t * 1.06, n, x] for t, n, x in H])
    case("clock-wrong", "before the words", [[t - 7, n, x] for t, n, x in H])
    case("hold-too-long", "before the words", H, hold=7.0)
    case("number-reused", "different text", H[:9] + [[H[9][0], H[8][1], H[9][2]]] + H[10:])
    case("out-of-order", "arrived after", H[:9] + [[H[9][0], H[10][1], H[10][2]], [H[10][0], H[9][1], H[9][2]]] + H[11:])
    def step(name, good): nonlocal ok; ok &= good; print(f"{'as expected' if good else 'MISSED':12}{name}")
    step("transcript with no fixes is refused", bool(publish(d, "hybrid")[0]))
    F = [(n, b, a) for a, b in WRONG for n in [next(int(n) for _, n, t in rows(d / "hybrid.tsv") if b in t)]]
    Path(d, "hybrid.fixes.tsv").write_text("".join(f"{n}\t{a}\t{b}\n" for n, a, b in F), "utf-8")
    raw = sha(d / "hybrid.tsv"); step("transcript with four fixes is clean", not publish(d, "hybrid")[0])
    step("raw log not changed", raw == sha(d / "hybrid.tsv")); step("not approved yet", not verify(d, "hybrid"))
    approve(d, "hybrid", "a person"); step("approved", verify(d, "hybrid"))
    v = d / "hybrid.vtt"; v.write_text(v.read_text("utf-8").replace("18:00", "19:00"), "utf-8"); step("a change after approval is noticed", not verify(d, "hybrid"))
    step("lost stretch is not published quietly", "gap" in publish(d, "outage")[0])
    gone = measure(d, "outage")["lost"]; sp = [(float(a), w) for a, w in rows(d / "speech.tsv")]
    Path(d, "outage.fixes.tsv").write_text("".join(f"+{a - .3:.2f}\t{b:.2f}\t{' '.join(w for t, w in sp if a <= t <= b)}\n" for a, b, _ in gone), "utf-8")
    step("lost stretch filled from the recording", not publish(d, "outage")[0])
    print("ALL AS EXPECTED" if ok else "SOMETHING MISSED"); return ok

if __name__ == "__main__":
    from tempfile import TemporaryDirectory
    with TemporaryDirectory(prefix="np-captions-") as scratch:
        sys.exit(not selftest(scratch))
