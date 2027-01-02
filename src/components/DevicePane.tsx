// Embedded Android emulator and USB device side panel (ChatPane right-hand split).
// Streams headless AVDs or physical Android phones via scrcpy H.264 -> WebCodecs <canvas>
// (with automatic ADB PNG screencap fallback), routes mouse/touch/key input to the device,
// installs APKs, captures screenshots into the chat, and tails filtered logcat.
import { useCallback, useEffect, useRef, useState } from 'react';
import { addToComposer } from './Composer';
import { appendToDraft, chatDraftKey } from './useDraft';
import './studio.css';
import type { AndroidFrameEvent, AndroidLogcatEntry, AndroidStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { Icon } from './Icon';
import { ResourceLockBadge } from './ResourceLockBadge';
import { Select } from './Select';

// The phone's screen is only sent while this panel is open. Closing it, or going to another chat,
// stops the stream; what was showing is kept here, so it starts again where I left it.
const screen: { open: number; resume: string | null } = { open: 0, resume: null };

/** Looks now and every `ms` until stopped, never while the last look is still going: a slow phone has one at a time. */
export function lookEvery(ms: number, look: () => Promise<void>): () => void {
  let looking = false;
  const next = () => {
    if (looking) return;
    looking = true;
    void look().finally(() => (looking = false));
  };
  next();
  const timer = setInterval(next, ms);
  return () => clearInterval(timer);
}

export function DevicePane({
  chatId,
  onScreenshotSaved,
  onError,
  onClose,
}: {
  chatId: number;
  /** Closes the panel (the same as its button on the rail). */
  onClose?(): void;
  /** Called after a device screenshot is saved into this chat's files/attachments. */
  onScreenshotSaved?(fileName: string): void;
  onError(message: string): void;
}) {
  const [status, setStatus] = useState<AndroidStatus | null>(null);
  const [selectedAvd, setSelectedAvd] = useState('');
  const [selectedSerial, setSelectedSerial] = useState('');
  const [visibleWindow, setVisibleWindow] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [streamState, setStreamState] = useState<'idle' | 'connecting' | 'streaming' | 'error'>('idle');
  const [streamMode, setStreamMode] = useState<'scrcpy' | 'screencap' | null>(null);
  const [dims, setDims] = useState<{ width: number; height: number }>({ width: 1080, height: 1920 });
  const [logcatOpen, setLogcatOpen] = useState(false);
  // An approximate notch and safe-area guide over the screen (a guide only: not read from the device).
  const [safeGuide, setSafeGuide] = useState(() => localStorage.getItem('nightport.device.safeGuide') === '1');
  const [guideBox, setGuideBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [logLevel, setLogLevel] = useState<'E' | 'W' | 'I'>('W');
  const [logFilter, setLogFilter] = useState('');
  const [logs, setLogs] = useState<{ entries: AndroidLogcatEntry[]; errors: number; warnings: number }>({
    entries: [],
    errors: 0,
    warnings: 0,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const decoderRef = useRef<VideoDecoder | null>(null);
  const configBytesRef = useRef<Uint8Array | null>(null);
  const gotKeyRef = useRef(false);
  const dragRef = useRef<{ down: boolean; x: number; y: number; lastMoveAt: number }>({
    down: false,
    x: 0,
    y: 0,
    lastMoveAt: 0,
  });

  const fail = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  const applyStatus = useCallback((st: AndroidStatus) => {
    setStatus(st);
    setSelectedAvd((cur) => (cur && st.avds.includes(cur) ? cur : (st.avds[0] ?? '')));
    const online = st.devices.filter((d) => d.state === 'device');
    setSelectedSerial((cur) =>
      cur && online.some((d) => d.serial === cur) ? cur : (st.streamingSerial ?? online[0]?.serial ?? ''),
    );
    if (st.streamingSerial) {
      setStreamState('streaming');
      setStreamMode(st.streamMode);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const st = await unwrap(api.android.refresh());
      applyStatus(st);
    } catch (e) {
      fail(e);
    }
  }, [applyStatus, fail]);

  const live = useRef<string | null>(null);
  live.current = streamState === 'streaming' || streamState === 'connecting' ? selectedSerial || null : null;
  useEffect(() => {
    let here = true;
    screen.open++;
    void (async () => {
      try {
        const st = await unwrap(api.android.refresh());
        if (!here) return;
        const was = st.streamingSerial ?? screen.resume;
        screen.resume = null;
        const online = st.devices.some((d) => d.serial === was && d.state === 'device');
        if (!was || !online) return applyStatus(st);
        // A stream says what its video is made of once, as it starts: one already running is started again.
        setSelectedSerial(was);
        setStreamState('connecting');
        applyStatus({ ...st, streamingSerial: null, streamMode: null });
        if (st.streamingSerial) await unwrap(api.android.stopStream());
        const started = await unwrap(api.android.startStream({ serial: was }));
        if (here) applyStatus(started);
      } catch (e) {
        if (!here) return;
        setStreamState((s) => (s === 'connecting' ? 'error' : s));
        fail(e);
      }
    })();
    return () => {
      here = false;
      screen.open--;
      if (!live.current) return;
      screen.resume = live.current;
      if (screen.open === 0) void api.android.stopStream();
    };
  }, [applyStatus, fail]);

  // Clean up WebCodecs VideoDecoder on unmount.
  const closeDecoder = useCallback(() => {
    const dec = decoderRef.current;
    decoderRef.current = null;
    configBytesRef.current = null;
    gotKeyRef.current = false;
    if (dec) {
      try {
        if (dec.state !== 'closed') dec.close();
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(() => closeDecoder, [closeDecoder]);

  const drawFrameToCanvas = useCallback((source: CanvasImageSource, width: number, height: number) => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0 || height <= 0) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.drawImage(source, 0, 0, width, height);
  }, []);

  const ensureDecoder = useCallback(
    (codec: string) => {
      if (typeof VideoDecoder === 'undefined') return null;
      if (decoderRef.current && decoderRef.current.state === 'configured') return decoderRef.current;
      closeDecoder();
      const dec = new VideoDecoder({
        output: (frame) => {
          try {
            drawFrameToCanvas(frame, frame.displayWidth || frame.codedWidth, frame.displayHeight || frame.codedHeight);
          } finally {
            frame.close();
          }
        },
        error: () => {
          closeDecoder();
        },
      });
      dec.configure({
        codec,
        hardwareAcceleration: 'prefer-hardware',
        optimizeForLatency: true,
      });
      decoderRef.current = dec;
      return dec;
    },
    [closeDecoder, drawFrameToCanvas],
  );

  // Subscribe to live Android video/PNG frames from main process.
  useEffect(() => {
    const off = api.android.onFrame((frame: AndroidFrameEvent) => {
      if (frame.kind === 'status') {
        setStreamState(frame.state === 'stopped' ? 'idle' : frame.state);
        if (frame.mode) setStreamMode(frame.mode);
        if (frame.state === 'stopped') closeDecoder();
        if (frame.message) setNote(frame.message);
        return;
      }
      if (frame.kind === 'meta') {
        setDims({ width: frame.width, height: frame.height });
        setStreamMode(frame.mode);
        setStreamState('streaming');
        return;
      }
      if (frame.kind === 'png') {
        setDims({ width: frame.width, height: frame.height });
        setStreamState('streaming');
        const blob = new Blob([Uint8Array.from(frame.data)], { type: 'image/png' });
        if (typeof createImageBitmap === 'function') {
          void createImageBitmap(blob)
            .then((bmp) => {
              drawFrameToCanvas(bmp, frame.width || bmp.width, frame.height || bmp.height);
              bmp.close();
            })
            .catch(() => undefined);
        }
        return;
      }
      if (frame.kind === 'h264') {
        if (frame.isConfig) {
          configBytesRef.current = frame.data;
          gotKeyRef.current = false;
          ensureDecoder(frame.codec ?? 'avc1.42e01f');
          return;
        }
        let dec = decoderRef.current;
        if (frame.isKeyframe && (!dec || dec.state !== 'configured')) {
          dec = ensureDecoder(frame.codec ?? 'avc1.42e01f');
        }
        if (!dec || dec.state !== 'configured') return;
        if (frame.isKeyframe) {
          gotKeyRef.current = true;
          const cfg = configBytesRef.current;
          let payload = frame.data;
          if (cfg && cfg.byteLength > 0) {
            const combined = new Uint8Array(cfg.byteLength + frame.data.byteLength);
            combined.set(cfg, 0);
            combined.set(frame.data, cfg.byteLength);
            payload = combined;
          }
          try {
            dec.decode(new EncodedVideoChunk({ type: 'key', timestamp: frame.ptsUs, data: payload }));
          } catch {
            closeDecoder();
          }
        } else if (gotKeyRef.current) {
          try {
            dec.decode(new EncodedVideoChunk({ type: 'delta', timestamp: frame.ptsUs, data: frame.data }));
          } catch {
            gotKeyRef.current = false;
          }
        }
      }
    });
    return off;
  }, [closeDecoder, drawFrameToCanvas, ensureDecoder]);

  const loadLogcat = useCallback(async () => {
    if (!selectedSerial) return;
    try {
      const r = await unwrap(api.android.logcat({ serial: selectedSerial, level: logLevel, filter: logFilter }));
      setLogs(r);
    } catch (e) {
      fail(e);
    }
  }, [selectedSerial, logLevel, logFilter, fail]);

  useEffect(() => {
    if (!logcatOpen || !selectedSerial) return;
    return lookEvery(3000, loadLogcat);
  }, [logcatOpen, selectedSerial, loadLogcat]);

  const activeSerial = selectedSerial || status?.streamingSerial || '';
  const activeDevice = status?.devices.find((d) => d.serial === activeSerial) ?? null;

  const handleStartAvd = async () => {
    if (!selectedAvd) return;
    setBusyAction('start-avd');
    setNote(`Starting ${selectedAvd}...`);
    try {
      const res = await unwrap(api.android.startEmulator({ avd: selectedAvd, visible: visibleWindow }));
      applyStatus(res.status);
      if (res.serial) {
        setSelectedSerial(res.serial);
        setNote(`Started ${res.avd} (${res.serial}). Connecting screen...`);
        const streamed = await unwrap(api.android.startStream({ serial: res.serial }));
        applyStatus(streamed);
        setNote(null);
      } else {
        setNote(`Started ${res.avd}; still booting. Press the look again button (the round arrow) in a moment.`);
      }
    } catch (e) {
      setNote(null);
      fail(e);
    } finally {
      setBusyAction(null);
    }
  };

  const handleStopAvd = async () => {
    if (!activeSerial) return;
    setBusyAction('stop-avd');
    try {
      const st = await unwrap(api.android.stopEmulator({ serial: activeSerial }));
      applyStatus(st);
      setStreamState('idle');
      setNote(`Stopped ${activeSerial}.`);
    } catch (e) {
      fail(e);
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleStream = async () => {
    if (!activeSerial) return;
    setBusyAction('stream');
    try {
      if (status?.streamingSerial === activeSerial && streamState === 'streaming') {
        await unwrap(api.android.stopStream());
        setStreamState('idle');
        await refresh();
      } else {
        setStreamState('connecting');
        const st = await unwrap(api.android.startStream({ serial: activeSerial }));
        applyStatus(st);
      }
    } catch (e) {
      setStreamState('error');
      fail(e);
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleBridge = async () => {
    if (!status) return;
    setBusyAction('bridge');
    try {
      const st = await unwrap(api.android.setBridgeEnabled({ enabled: !status.bridgeEnabled }));
      applyStatus(st);
    } catch (e) {
      fail(e);
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstallApk = async () => {
    if (!activeSerial) return;
    setBusyAction('apk');
    try {
      const apkPath = await unwrap(api.android.pickApk());
      if (!apkPath) return;
      setNote('Installing APK...');
      const out = await unwrap(api.android.installApk({ serial: activeSerial, apkPath }));
      setNote(out);
    } catch (e) {
      fail(e);
    } finally {
      setBusyAction(null);
    }
  };

  const handleScreenshotToChat = async () => {
    if (!activeSerial) return;
    setBusyAction('shot');
    try {
      const att = await unwrap(api.android.attachScreenshot({ chatId, serial: activeSerial }));
      setNote(`Saved ${att.name} to chat files.`);
      onScreenshotSaved?.(att.name);
    } catch (e) {
      fail(e);
    } finally {
      setBusyAction(null);
    }
  };

  /** A frame of the screen, saved to this chat and put in its message box to send with what I write. */
  const handleSendFrame = async () => {
    if (!activeSerial) return;
    setBusyAction('frame');
    try {
      const att = await unwrap(api.android.attachScreenshot({ chatId, serial: activeSerial }));
      setNote(
        (await addToComposer(chatId, att))
          ? 'The frame is in your message box. Say what to look at, then send.'
          : 'The frame is saved, but the message box already holds as many files as a message can take.',
      );
    } catch (e) {
      fail(e);
    } finally {
      setBusyAction(null);
    }
  };

  /** An error line from the logs, into this chat's message box (not sent until I send it). */
  const sendErrorToChat = (entry: AndroidLogcatEntry) => {
    appendToDraft(
      chatDraftKey(chatId),
      `This error came up on the device:\n\n\`\`\`\n${entry.level}/${entry.tag}: ${entry.message}\n\`\`\``,
    );
    setNote('The error is in your message box.');
  };

  const toggleSafeGuide = () =>
    setSafeGuide((on) => {
      localStorage.setItem('nightport.device.safeGuide', on ? '0' : '1');
      return !on;
    });

  // Where the screen is drawn inside the stage, so the guide lies exactly over it.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !safeGuide) return;
    const measure = () => {
      const stage = canvas.parentElement;
      if (!stage) return;
      const c = canvas.getBoundingClientRect();
      const st = stage.getBoundingClientRect();
      setGuideBox({ left: c.left - st.left, top: c.top - st.top, width: c.width, height: c.height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(canvas);
    if (canvas.parentElement) ro.observe(canvas.parentElement);
    return () => ro.disconnect();
  }, [safeGuide, dims.width, dims.height, streamState]);

  const toDeviceCoords = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return { x: Math.round(rx * dims.width), y: Math.round(ry * dims.height) };
  };

  const onCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeSerial || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    const pt = toDeviceCoords(e);
    dragRef.current = { down: true, x: pt.x, y: pt.y, lastMoveAt: Date.now() };
    if (streamMode === 'scrcpy') {
      void api.android.touch({ serial: activeSerial, action: 'down', x: pt.x, y: pt.y });
    }
  };

  const onCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeSerial || !dragRef.current.down || streamMode !== 'scrcpy') return;
    const now = Date.now();
    if (now - dragRef.current.lastMoveAt < 25) return;
    dragRef.current.lastMoveAt = now;
    const pt = toDeviceCoords(e);
    void api.android.touch({ serial: activeSerial, action: 'move', x: pt.x, y: pt.y });
  };

  const onCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeSerial || !dragRef.current.down) return;
    dragRef.current.down = false;
    const pt = toDeviceCoords(e);
    if (streamMode === 'scrcpy') {
      void api.android.touch({ serial: activeSerial, action: 'up', x: pt.x, y: pt.y });
    } else {
      const dx = pt.x - dragRef.current.x;
      const dy = pt.y - dragRef.current.y;
      if (Math.hypot(dx, dy) > 24) {
        void api.android.swipe({
          serial: activeSerial,
          x1: dragRef.current.x,
          y1: dragRef.current.y,
          x2: pt.x,
          y2: pt.y,
        });
      } else {
        void api.android.touch({ serial: activeSerial, action: 'up', x: pt.x, y: pt.y });
      }
    }
  };

  const onCanvasKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (!activeSerial) return;
    const keyMap: Record<string, string> = {
      Enter: 'ENTER',
      Backspace: 'DEL',
      Escape: 'BACK',
      ArrowUp: 'DPAD_UP',
      ArrowDown: 'DPAD_DOWN',
      ArrowLeft: 'DPAD_LEFT',
      ArrowRight: 'DPAD_RIGHT',
    };
    if (keyMap[e.key]) {
      e.preventDefault();
      void api.android.key({ serial: activeSerial, key: keyMap[e.key]! });
      return;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      void api.android.text({ serial: activeSerial, text: e.key });
    }
  };

  const onlineDevices = status?.devices.filter((d) => d.state === 'device') ?? [];

  return (
    <aside className="changes device-pane inspector" data-testid="device-pane" aria-label="Device Playtest Lab">
      <div className="inspector-head device-head">
        <div className="device-head-title">
          <Icon name="phone" size={15} />
          <strong>Device Playtest Lab</strong>
          <ResourceLockBadge resource="android" allowTakeover />
        </div>
        <div className="device-head-actions">
          <button
            type="button"
            className="ghost icon-only"
            disabled={busyAction !== null}
            onClick={() => void refresh()}
            aria-label="Look again for emulators and phones"
            title="Look again for emulators and phones"
            data-testid="android-refresh-btn"
          >
            <Icon name="refresh" size={15} />
          </button>
          {onClose && (
            <button
              type="button"
              className="ghost icon-only"
              onClick={onClose}
              aria-label="Close Device Playtest Lab"
              title="Close"
              data-testid="device-close"
            >
              <Icon name="x" size={15} />
            </button>
          )}
        </div>
      </div>

      {status && !status.adbFound && (
        <div className="device-empty" data-testid="android-missing-sdk">
          <p>The Android SDK wasn't found on this computer.</p>
          <p className="muted">
            Install the SDK's Platform Tools and Emulator (Android Studio does this), or set{' '}
            <code>ANDROID_SDK_ROOT</code>, then press the round arrow above to look again.
          </p>
        </div>
      )}

      {status?.adbFound && (
        <>
          <div className="device-toolbar">
            {status.avds.length > 0 && (
              <div className="device-row">
                <span className="device-row-label">Emulator</span>
                <Select
                  className="text-input device-select"
                  aria-label="Emulator to start"
                  value={selectedAvd}
                  onChange={(e) => setSelectedAvd(e.target.value)}
                  data-testid="android-avd-select"
                >
                  {status.avds.map((avd) => (
                    <option key={avd} value={avd}>
                      {avd}
                    </option>
                  ))}
                </Select>
                <button
                  type="button"
                  className="primary small"
                  disabled={!selectedAvd || busyAction !== null}
                  onClick={() => void handleStartAvd()}
                  data-testid="android-start-avd"
                >
                  {busyAction === 'start-avd' ? 'Starting...' : 'Start emulator'}
                </button>
                <label className="device-check" title="Also open the emulator in its own window, outside Nightport">
                  <input type="checkbox" checked={visibleWindow} onChange={(e) => setVisibleWindow(e.target.checked)} />
                  <span>Own window</span>
                </label>
              </div>
            )}

            {onlineDevices.length > 0 && (
              <div className="device-row device-pick">
                <Select
                  className="text-input device-select"
                  aria-label="Device to show"
                  value={activeSerial}
                  onChange={(e) => setSelectedSerial(e.target.value)}
                  data-testid="android-device-select"
                >
                  {onlineDevices.map((d) => (
                    <option key={d.serial} value={d.serial}>
                      {d.avdName ?? d.model ?? d.serial} ({d.serial})
                    </option>
                  ))}
                </Select>
                <button
                  type="button"
                  className={`small notch-toggle${safeGuide ? ' primary' : ' secondary'}`}
                  aria-pressed={safeGuide}
                  onClick={toggleSafeGuide}
                  title="An approximate notch and safe-area guide over the screen. A guide only: not read from the device."
                  data-testid="android-btn-safe-guide"
                >
                  Notch
                </button>
                <button
                  type="button"
                  className="secondary small icon-only"
                  disabled={!activeSerial}
                  onClick={() => void api.android.rotate({ serial: activeSerial })}
                  aria-label="Rotate"
                  title="Rotate the device"
                  data-testid="android-btn-rotate"
                >
                  <Icon name="refresh" size={14} />
                </button>
              </div>
            )}
            {onlineDevices.length > 0 && (
              <div className="device-row">
                <button
                  type="button"
                  className="secondary small"
                  disabled={!activeSerial || busyAction !== null}
                  onClick={() => void handleToggleStream()}
                  data-testid="android-stream-toggle"
                >
                  {status.streamingSerial === activeSerial && streamState === 'streaming'
                    ? 'Hide screen'
                    : 'Show screen'}
                </button>
                {activeDevice?.isEmulator && (
                  <button
                    type="button"
                    className="ghost small"
                    disabled={busyAction !== null}
                    onClick={() => void handleStopAvd()}
                    data-testid="android-stop-avd"
                  >
                    Stop emulator
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="device-stage phone-frame" data-testid="android-stage">
            <canvas
              ref={canvasRef}
              tabIndex={0}
              className={`device-canvas ${dims.width > dims.height ? 'landscape' : 'portrait'}${streamState === 'streaming' ? ' live' : ''}`}
              style={{ aspectRatio: `${dims.width} / ${dims.height}` }}
              width={dims.width}
              height={dims.height}
              onPointerDown={onCanvasPointerDown}
              onPointerMove={onCanvasPointerMove}
              onPointerUp={onCanvasPointerUp}
              onKeyDown={onCanvasKeyDown}
              aria-label="Android device screen. What you type goes to the device; Tab moves on."
              data-testid="android-screen"
            />
            {streamState !== 'streaming' && (
              <div className="device-overlay" data-testid="android-overlay">
                <p>
                  {streamState === 'connecting'
                    ? 'Connecting to the screen...'
                    : onlineDevices.length > 0
                      ? 'Press Show screen to see and control this device.'
                      : status.avds.length > 0
                        ? 'Start an emulator above, or connect a phone over USB.'
                        : 'No emulator is set up yet. Make one in Android Studio, or connect a phone over USB.'}
                </p>
                {status.scrcpyFound && (
                  <p className="muted">Live video is ready (scrcpy {status.scrcpyVersion ?? ''}).</p>
                )}
              </div>
            )}
            {safeGuide && guideBox && streamState === 'streaming' && (
              <div
                className={`safe-guide ${dims.width > dims.height ? 'landscape' : 'portrait'}`}
                style={{ left: guideBox.left, top: guideBox.top, width: guideBox.width, height: guideBox.height }}
                aria-hidden="true"
                data-testid="android-safe-guide"
              >
                <span className="safe-guide-notch" />
                <span className="safe-guide-inset" />
              </div>
            )}
            {streamState === 'streaming' && (
              <span className="device-mode-badge" data-testid="android-stream-mode">
                {streamMode === 'scrcpy' ? 'Live video' : 'Screenshots'}
              </span>
            )}
          </div>

          <div className="device-send" role="group" aria-label="Send">
            <button
              type="button"
              className="primary small"
              disabled={!activeSerial || busyAction !== null}
              onClick={() => void handleSendFrame()}
              title="Save a frame of the screen and put it in this chat's message box"
              data-testid="android-btn-send-frame"
            >
              <Icon name="image" size={14} />
              Send frame to chat
            </button>
            <button
              type="button"
              className="secondary small"
              disabled={!activeSerial || busyAction !== null}
              onClick={() => void handleScreenshotToChat()}
              data-testid="android-btn-shot"
            >
              Save screenshot
            </button>
          </div>

          <div className="device-controls" role="group" aria-label="Device buttons">
            <button
              type="button"
              className="ghost small"
              disabled={!activeSerial}
              onClick={() => void api.android.key({ serial: activeSerial, key: 'BACK' })}
              data-testid="android-btn-back"
            >
              Back
            </button>
            <button
              type="button"
              className="ghost small"
              disabled={!activeSerial}
              onClick={() => void api.android.key({ serial: activeSerial, key: 'HOME' })}
              data-testid="android-btn-home"
            >
              Home
            </button>
            <button
              type="button"
              className="ghost small"
              disabled={!activeSerial}
              onClick={() => void api.android.key({ serial: activeSerial, key: 'APP_SWITCH' })}
              data-testid="android-btn-recents"
            >
              Recents
            </button>
            <div className="segmented" role="group" aria-label="Orientation">
              {(['portrait', 'landscape'] as const).map((o) => {
                const now = dims.width > dims.height ? 'landscape' : 'portrait';
                return (
                  <button
                    key={o}
                    type="button"
                    className={now === o ? 'on' : ''}
                    aria-pressed={now === o}
                    disabled={!activeSerial}
                    title={now === o ? `The device is in ${o} now` : `Turn the device to ${o}`}
                    onClick={() => {
                      if (now !== o) void api.android.rotate({ serial: activeSerial });
                    }}
                    data-testid={`android-orient-${o}`}
                  >
                    {o === 'portrait' ? 'Portrait' : 'Landscape'}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="ghost small"
              disabled={!activeSerial || busyAction !== null}
              onClick={() => void handleInstallApk()}
              data-testid="android-btn-apk"
            >
              Install APK
            </button>
          </div>

          <div className="inspector-tabs" role="group" aria-label="Device tools">
            <button
              type="button"
              className={logcatOpen ? 'on' : ''}
              aria-expanded={logcatOpen}
              disabled={!activeSerial}
              onClick={() => setLogcatOpen((o) => !o)}
              data-testid="android-btn-logcat"
            >
              Logcat
              {logs.errors > 0 ? ` (${logs.errors} ${logs.errors === 1 ? 'error' : 'errors'})` : ''}
            </button>
            {status && (
              <button
                type="button"
                className={status.bridgeEnabled ? 'on' : ''}
                disabled={busyAction !== null}
                onClick={() => void handleToggleBridge()}
                aria-pressed={status.bridgeEnabled}
                title="Lets chats look at this device (screenshots, logs) and ask to tap, install your app and start emulators"
                data-testid="android-bridge-toggle"
              >
                Chat tools: {status.bridgeEnabled ? 'on' : 'off'}
              </button>
            )}
          </div>

          {note && (
            <div className="device-note muted" data-testid="android-note">
              <span>{note}</span>
              <button type="button" className="ghost small" onClick={() => setNote(null)}>
                Dismiss
              </button>
            </div>
          )}

          {logcatOpen && activeSerial && (
            <div className="device-logcat" data-testid="android-logcat">
              <div className="device-logcat-bar">
                <Select
                  className="text-input"
                  aria-label="Which log lines to show"
                  value={logLevel}
                  onChange={(e) => setLogLevel(e.target.value as 'E' | 'W' | 'I')}
                >
                  <option value="E">Errors</option>
                  <option value="W">Warnings and errors</option>
                  <option value="I">Everything</option>
                </Select>
                <input
                  type="text"
                  className="text-input"
                  aria-label="Only lines containing"
                  placeholder="Only lines containing..."
                  value={logFilter}
                  onChange={(e) => setLogFilter(e.target.value)}
                />
                <button type="button" className="ghost small" onClick={() => void loadLogcat()}>
                  Reload logs
                </button>
                <button
                  type="button"
                  className="ghost small"
                  onClick={() =>
                    void unwrap(api.android.clearLogcat({ serial: activeSerial }))
                      .then(() => setLogs({ entries: [], errors: 0, warnings: 0 }))
                      .catch(fail)
                  }
                >
                  Clear logs
                </button>
              </div>
              <div className="device-logcat-list mono">
                {logs.entries.length === 0 && <div className="muted">No log lines match.</div>}
                {logs.entries.map((entry, idx) => (
                  <div key={idx} className={`log-line lvl-${entry.level.toLowerCase()}`}>
                    <span className="log-lvl">{entry.level}</span>
                    <span className="log-tag">{entry.tag}:</span> {entry.message}
                    {(entry.level === 'E' || entry.level === 'F') && (
                      <button
                        type="button"
                        className="ghost small log-send"
                        onClick={() => sendErrorToChat(entry)}
                        data-testid={`android-log-send-${idx}`}
                      >
                        Send error to chat
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </aside>
  );
}
