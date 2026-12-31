"""Check the exact FFmpeg argument lists in the bundled guide with disposable impulses."""
import json
from pathlib import Path
import shlex
import struct
import subprocess
import tempfile
import wave

pack = Path(__file__).resolve().parents[3] / 'electron/knowledge/packs/process-video.json'
guide = next(e for e in json.loads(pack.read_text()) if e['id'].endswith('/sound-layers'))
picture, mix = [shlex.split(line) for line in guide['body'].splitlines() if line.startswith('ffmpeg ')]
assert picture[0] == mix[0] == 'ffmpeg'
with tempfile.TemporaryDirectory() as tmp:
    expected = bytearray(192000)
    pictures = set()
    for index, name in enumerate(['contact', 'body', 'room'], start=1):
        samples = bytearray(len(expected))
        for buf in (samples, expected):
            struct.pack_into('<h', buf, index * 48000, 4000)
        with wave.open(str(Path(tmp, name + '.wav')), 'wb') as stream:
            stream.setparams((1, 2, 48000, 0, 'NONE', 'NONE'))
            stream.writeframes(samples)
        subprocess.run([arg.replace('contact.', name + '.') for arg in picture], cwd=tmp, check=True)
        png = Path(tmp, name + '.png').read_bytes()
        assert struct.unpack('>II', png[16:24]) == (864, 120)
        pictures.add(png)
    assert len(pictures) == 3
    subprocess.run(mix, cwd=tmp, check=True)
    with wave.open(str(Path(tmp, 'sum.wav')), 'rb') as stream:
        assert stream.getframerate() == 48000 and stream.getnframes() == 96000
        assert stream.readframes(96000) == expected
print('Three distinct lanes and exact sample sum passed')
