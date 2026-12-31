"""Synthetic SFX diagnostic. Python 3.10+, FFmpeg. Pass an output directory."""
import math
import random
import subprocess
import sys
import wave
from array import array
from pathlib import Path

root = Path(sys.argv[1])
root.mkdir(parents=True, exist_ok=True)
rate = 48000
rng = random.Random(71)


def save(name, values):
    assert max(map(abs, values)) < 1
    pcm = array("h", (round(x * 32767) for x in values))
    if sys.byteorder != "little":
        pcm.byteswap()
    with wave.open(str(root / (name + ".wav")), "wb") as w:
        w.setparams((1, 2, rate, 0, "NONE", "NONE"))
        w.writeframes(pcm.tobytes())


def filter_audio(source, target, chain):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(root / (source + ".wav")),
                    "-af", chain, str(root / (target + ".wav"))], check=True)
    with wave.open(str(root / (target + ".wav")), "rb") as w:
        assert w.getframerate() == rate and w.getnchannels() == 1 and w.getsampwidth() == 2
        samples = array("h", w.readframes(w.getnframes()))
        if sys.byteorder != "little":
            samples.byteswap()
        return samples


layers = []
for name, ms, hz, decay, gain in [
    ("scuff", -60, 0, .019, .046), ("strike", 0, 0, .004, .29),
    ("body", 25, 75, .115, .28), ("grit", 81, 0, .014, .072),
    ("room", 130, 114, .18, .048),
]:
    values = []
    for i in range(rate):
        t = i / rate
        excitation = math.sin(math.tau * hz * t) if hz else rng.uniform(-1, 1)
        values.append(gain * excitation * math.exp(-t / decay))
    layers.append((name, ms, values))
    save(name, values)


def mix(name, stagger, harmonics):
    result = [0.] * (rate * 2)
    for label, ms, values in layers:
        start = (100 + ms * stagger) * 48
        for i, v in enumerate(values):
            result[start + i] += v
            if label == "body" and harmonics:
                result[start + i] += .055 * math.sin(math.tau * 300 * i / rate) * math.exp(-i / (rate * .115))
    save(name, result)


mix("stack", False, False)
mix("stagger", True, False)
mix("presence", True, True)
slow = filter_audio("body", "slow", "asetrate=24000,aresample=48000")
assert abs(len(slow) - 2 * rate) <= 2
rms = []
for name in ("stagger", "presence"):
    data = filter_audio(name, name + "-proxy", "highpass=f=250:p=2")
    window = data[rate // 5:rate // 4]
    rms.append(math.sqrt(sum(x*x for x in window) / len(window)))
delta = 20 * math.log10(rms[1] / rms[0])
print("Filtered body window gain in dB", round(delta, 2))
assert delta > 2
