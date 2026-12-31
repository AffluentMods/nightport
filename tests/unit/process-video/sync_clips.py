"""sync_clips.py DIR : 60 s of flashes and beeps with known faults. Needs only FFmpeg."""
import array, math, os, subprocess, sys
os.makedirs(sys.argv[1], exist_ok=False); os.chdir(sys.argv[1])
FPS, SEC, RATE, W, H = 30, 60, 48000, 160, 90

def ff(*a, data=None):
    r = subprocess.run(["ffmpeg", "-y", "-v", "error", *a], input=data, stderr=subprocess.PIPE)
    if r.returncode: sys.exit(r.stderr.decode(errors="replace"))

events, f = [], 30                       # uneven spacing, so a wrong pairing shows up
for i in range(99):
    if f > (SEC - 1) * FPS: break
    events.append(f); f += [45, 71, 53, 88, 62][i % 5]
lit = {e + k for e in events for k in range(3)}
video = b"".join((b"\xeb" if n in lit else b"\x10") * (W * H) for n in range(SEC * FPS))
pcm = array.array("h", bytes(2 * SEC * RATE))
for e in events:
    for k in range(RATE // 20): pcm[e * RATE // FPS + k] = int(16000 * math.sin(2 * math.pi * 1000 * k / RATE))
ff("-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
   "-c:v", "libx264", "-g", "30", "-pix_fmt", "yuv420p", "v.mp4", data=video)
ff("-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "-", "a.wav", data=pcm.tobytes())
AV, AAC = ["-map", "0:v", "-map", "1:a"], ["-c:a", "aac", "-b:a", "128k"]
ff("-i", "v.mp4", "-i", "a.wav", *AV, "-c:v", "copy", *AAC, "good.mp4")
ff("-i", "v.mp4", "-itsoffset", "0.12", "-i", "a.wav", *AV, "-c:v", "copy", *AAC, "late.mp4")
ff("-i", "v.mp4", "-i", "a.wav", *AV, "-c:v", "copy", "-af", "asetrate=47904,aresample=48000", *AAC, "clock.mp4")
# A recorder that skips still frames: 0-20 s full, 20-40 s one in three plus every change, then full.
ff("-i", "v.mp4", "-i", "a.wav", *AV, "-vf", "select='not(between(t,20,40))+not(mod(n,3))+gt(scene,0.1)'",
   "-fps_mode", "vfr", "-c:v", "libx264", "-g", "30", *AAC, "vfr.mp4")
# The same frames after a tool counted them and threw their times away.
ff("-r", "30", "-i", "vfr.mp4", "-i", "a.wav", *AV, "-c:v", "libx264", *AAC, "flattened.mp4")
# A capture that lost 200 ms, and one that lost 50 ms, of sound at about 30 s: times kept, samples gone.
for ms in (200, 50):
    ff("-i", "v.mp4", "-i", "a.wav", *AV, "-c:v", "copy", "-af",
       f"asetnsamples=480,aselect='not(between(t,30.5,{30.4949 + ms / 1000}))'", "-c:a", "pcm_s16le", f"gap{ms}.mkv")
# 30 fps frames labelled 29.97, with the sound left alone.
ff("-r", "30000/1001", "-i", "v.mp4", "-i", "a.wav", *AV, "-c:v", "libx264", *AAC, "label.mp4")
# Phone-like: every frame kept, but its time wanders by up to 6 ms.
ff("-i", "v.mp4", "-i", "a.wav", *AV, "-vf", "settb=1/90000,setpts='PTS+540*sin(N*1.7)'", "-enc_time_base", "1:90000",
   "-fps_mode", "passthrough", "-c:v", "libx264", "-g", "30", "-bf", "0", *AAC, "jit.mp4")
# A stored delay: uncompressed sound 120 ms late, and a picture 120 ms late.
ff("-i", "v.mp4", "-itsoffset", "0.12", "-i", "a.wav", *AV, "-c", "copy", "late_pcm.mov")
ff("-itsoffset", "0.12", "-i", "v.mp4", "-i", "a.wav", *AV, "-c:v", "copy", *AAC, "picture_late.mp4")
print(len(events), "events")
