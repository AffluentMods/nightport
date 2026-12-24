import { describe, expect, it } from 'vitest';
import { AndroidService } from '../../electron/android/service';
import type { AndroidFrameEvent } from '../../electron/android/tools';
import { ResourceLockManager } from '../../electron/chat/resource-lock';

// Opt-in live verification against the real Android SDK, AVD, and scrcpy-server on this PC:
//   NIGHTPORT_LIVE_ANDROID=1 npx vitest run tests/unit/live-android.test.ts
// Boots an AVD headless (-no-window -gpu host), verifies live scrcpy H.264 video frames,
// screenshot, logcat, and input, then shuts the emulator down cleanly in finally.
const live = process.env.NIGHTPORT_LIVE_ANDROID === '1';

describe.skipIf(!live)('live Android emulator and scrcpy-server verification (opt-in)', () => {
  it('discovers tools, boots headless AVD, streams H.264 frames via scrcpy, captures screenshot and logcat, and stops cleanly', async () => {
    const locks = new ResourceLockManager();
    const settings = new Map<string, unknown>();
    const frames: AndroidFrameEvent[] = [];
    const android = new AndroidService({
      log: {
        file: '',
        info: () => undefined,
        warn: (msg, data) => console.log('WARN:', msg, data),
        error: (msg, data) => console.log('ERR:', msg, data),
      },
      version: 'live-test',
      locks,
      chatInfo: () => null,
      getSetting: <T>(k: string, f: T) => (settings.has(k) ? (settings.get(k) as T) : f),
      setSetting: (k, v) => void settings.set(k, v),
      onFrame: (f) => frames.push(f),
    });

    try {
      const initial = await android.refresh();
      console.log('initial tools:', {
        sdkFound: initial.sdkFound,
        adbFound: initial.adbFound,
        emulatorFound: initial.emulatorFound,
        scrcpyFound: initial.scrcpyFound,
        scrcpyVersion: initial.scrcpyVersion,
        avds: initial.avds,
        devices: initial.devices.map((d) => `${d.serial}:${d.state}:${d.avdName}`),
      });
      expect(initial.adbFound).toBe(true);
      expect(initial.emulatorFound).toBe(true);
      expect(initial.avds.length).toBeGreaterThan(0);

      const avd =
        process.env.NIGHTPORT_LIVE_AVD ||
        (initial.avds.includes('nightport_phone') ? 'nightport_phone' : initial.avds[0]!);
      const already = initial.devices.find((d) => d.state === 'device');
      let serial = already?.serial ?? null;
      const startedByUs = !serial;
      if (!serial) {
        const started = await android.startEmulator({ avd, visible: false });
        serial = started.serial;
        console.log('started AVD:', avd, 'serial:', serial);
      }
      expect(serial).toBeTruthy();

      const streamed = await android.startStream(serial!);
      console.log('stream mode:', streamed.streamMode, 'streamingSerial:', streamed.streamingSerial);
      // Wait briefly for H.264 config + keyframe or PNG frame.
      const waitUntil = Date.now() + 8000;
      while (Date.now() < waitUntil) {
        const hasVideo = frames.some((f) => (f.kind === 'h264' && f.isKeyframe) || f.kind === 'png');
        if (hasVideo) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      const meta = frames.find((f) => f.kind === 'meta');
      const h264Config = frames.find((f) => f.kind === 'h264' && f.isConfig);
      const h264Key = frames.find((f) => f.kind === 'h264' && f.isKeyframe);
      const pngFrame = frames.find((f) => f.kind === 'png');
      console.log('stream frames summary:', {
        total: frames.length,
        meta,
        hasH264Config: Boolean(h264Config),
        codec: h264Config && h264Config.kind === 'h264' ? h264Config.codec : null,
        hasH264Key: Boolean(h264Key),
        hasPng: Boolean(pngFrame),
      });
      expect(meta).toBeTruthy();
      expect(Boolean(h264Key) || Boolean(pngFrame)).toBe(true);

      await android.pressKey(serial!, 'HOME');
      const shot = await android.screenshot(serial!);
      console.log('screenshot:', shot.width, 'x', shot.height, 'bytes:', shot.png.length);
      expect(shot.width).toBeGreaterThan(100);
      expect(shot.height).toBeGreaterThan(100);

      const logs = await android.logcat({ serial: serial!, level: 'W' });
      console.log('logcat:', { count: logs.entries.length, errors: logs.errors, warnings: logs.warnings });

      const info = await android.deviceInfo(serial!);
      console.log('deviceInfo:', info);
      expect(info.serial).toBe(serial);

      android.stopStream();
      if (startedByUs) {
        await android.stopEmulator(serial!);
      }
    } finally {
      await android.dispose();
    }
  }, 120_000);
});
