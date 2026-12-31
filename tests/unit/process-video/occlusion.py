"""Round-trip an original timing strip through FFmpeg. No external assets."""
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

W, H = 384, 32

def frame(i, slip):
    bg = 16 if i < 48 else 48 if i < 96 else 80
    row = bytearray([bg] * W)
    x = 200 + 4 * (i - 65) if 48 <= i < 96 else 96
    if 78 <= i < 96:
        x -= slip
    row[x-1:x+2] = bytes([250]) * 3
    if 48 <= i < 96:
        row[202:251] = bytes([120]) * 49
    return bytes(row) * H

def check(path, slip):
    run(['ffmpeg','-v','error','-f','rawvideo','-pix_fmt','gray','-s',f'{W}x{H}',
         '-framerate','24','-i','-','-c:v','libx264','-crf','12',str(path)],
        input=b''.join(frame(i,slip) for i in range(144)),check=True)
    data = run(['ffmpeg','-v','error','-i',str(path),'-pix_fmt','gray','-f','rawvideo','-'],
               capture_output=True,check=True).stdout
    assert len(data) == 144*W*H
    bad=[]
    for i in range(144):
        row=data[i*W*H:i*W*H+W]
        assert abs(row[0] - (16 if i<48 else 48 if i<96 else 80)) <= 4
        seen=[x for x,v in enumerate(row) if v>200]
        if 66 <= i <= 77:
            assert not seen
        elif 48 <= i < 96 and (not seen or abs(sum(seen)/len(seen)-(200+4*(i-65)))>2):
            bad.append(i)
    return bad

with TemporaryDirectory(prefix='np-cut-') as root:
    assert check(Path(root)/'aligned.mp4',0) == []
    assert check(Path(root)/'slip.mp4',12) == list(range(78,96))
    print('Clean cut passed. Detected slip on frames 78 through 95.')
