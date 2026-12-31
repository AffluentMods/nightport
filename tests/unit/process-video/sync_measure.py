"""sync_measure.py FILE [--count] : flash-to-beep offsets. Positive = sound late.
--count ignores stored times, like a tool that counts frames and samples."""
import array, json, re, subprocess, sys
from fractions import Fraction

def run(args):
    r = subprocess.run(args, capture_output=True)
    if r.returncode: sys.exit(r.stderr.decode(errors="replace")[-800:])
    return r.stdout

def rises(values, times, level, quiet):
    out, last_loud = [], -9.0
    for v, t in zip(values, times):
        if v > level:
            if t - last_loud > quiet: out.append(t)
            last_loud = t
    return out

def measure(path, count=False):
    s = json.loads(run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
        "stream=r_frame_rate,avg_frame_rate", "-of", "json", path]))["streams"][0]
    r, avg = (Fraction(s[k]) for k in ("r_frame_rate", "avg_frame_rate"))
    frame = float(1 / (r if r < 3 * avg else avg))   # jittery files can claim 90000 fps
    text = run(["ffmpeg", "-v", "error", "-i", path, "-map", "0:v:0", "-vf",
        "signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-", "-fps_mode", "passthrough", "-f", "null", "-"]).decode()
    pts = [float(x) for x in re.findall(r"pts_time:(\S+)", text)]
    luma = [float(x) for x in re.findall(r"YAVG=(\S+)", text)]
    if count: pts = [i * frame for i in range(len(pts))]
    keep = [] if count else ["-af", "aresample=async=1:min_hard_comp=0.005:first_pts=0"]
    pcm = array.array("h", run(["ffmpeg", "-v", "error", "-i", path, "-map", "0:a:0", *keep,
        "-ac", "1", "-ar", "48000", "-f", "s16le", "-"]))
    loud = [abs(x) for x in pcm]
    beeps = rises(loud, (i / 48000 for i in range(len(loud))), max(loud) * 0.3, 0.3)
    flashes = rises(luma, pts, (max(luma) + min(luma)) / 2, 0.3)
    out = dict(file=path, r=s["r_frame_rate"], avg=s["avg_frame_rate"], frames=len(pts),
               flashes=len(flashes), beeps=len(beeps))
    if len(flashes) != len(beeps) or len(flashes) < 4:
        return {**out, "verdict": "UNPAIRED: look at the file, do not trust a number"}
    off = [b - f for f, b in zip(flashes, beeps)]
    n = len(off); mt = sum(flashes) / n; mo = sum(off) / n
    slope = sum((t - mt) * (o - mo) for t, o in zip(flashes, off)) / sum((t - mt) ** 2 for t in flashes)
    rest = [o - (mo + slope * (t - mt)) for t, o in zip(flashes, off)]
    jump, at = max((abs(off[i] - off[i - 1]), flashes[i]) for i in range(1, n))
    half = frame / 2
    grown = slope * (flashes[-1] - flashes[0])
    if max(map(abs, off)) <= half: verdict = "IN SYNC (within half a frame)"
    elif jump > 2 * half and jump > 0.6 * (max(off) - min(off)): verdict = "STEP"
    elif max(map(abs, rest)) > 2 * half: verdict = "UNEVEN: timing lost, repair from the original"
    elif abs(grown) > half: verdict = "DRIFT"
    else: verdict = "CONSTANT OFFSET"
    return {**out, "first_ms": round(off[0] * 1000, 1), "last_ms": round(off[-1] * 1000, 1),
            "worst_ms": round(max(off, key=abs) * 1000, 1), "drift_ppm": round(slope * 1e6),
            "uneven_ms": round(max(map(abs, rest)) * 1000, 1), "biggest_jump_ms": round(jump * 1000, 1),
            "jump_at_s": round(at, 2), "verdict": verdict}

if __name__ == "__main__":
    for p in [a for a in sys.argv[1:] if a != "--count"]:
        print(json.dumps(measure(p, "--count" in sys.argv)))
