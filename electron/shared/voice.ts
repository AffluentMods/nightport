// What speech to text takes, shared by the contract (and so the preload) and the transcriber.

/** What the recorder may send (MediaRecorder's Opus in WebM or Ogg; WAV and MP4 for other sources). */
export const VOICE_MIME = ['audio/webm', 'audio/ogg', 'audio/wav', 'audio/mp4'] as const;
export type VoiceMime = (typeof VOICE_MIME)[number];

/** OpenAI's limit for one file. */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

/** On-device dictation takes plain sound: 16 kHz, one channel, 16 bits. */
export const WAV_RATE = 16_000;
/** The longest recording (15 minutes) as plain sound is 28.8 MB. It never leaves the computer. */
export const MAX_WAV_BYTES = 30 * 1024 * 1024;

/** Samples from -1 to 1 as a WAV file. */
export function encodeWav(samples: Float32Array): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const v = new DataView(bytes.buffer);
  const word = (at: number, s: string) => {
    for (let i = 0; i < 4; i++) bytes[at + i] = s.charCodeAt(i);
  };
  word(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  word(8, 'WAVE');
  word(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, WAV_RATE, true);
  v.setUint32(28, WAV_RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  word(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    v.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  return bytes;
}

/** The sound in a WAV that encodeWav made; null for any other file. */
export function wavSamples(wav: Uint8Array): DataView | null {
  if (wav.byteLength <= 44 || wav.byteLength > MAX_WAV_BYTES) return null;
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const ok =
    v.getUint32(0) === 0x52494646 && // RIFF
    v.getUint32(8) === 0x57415645 && // WAVE
    v.getUint32(36) === 0x64617461 && // data
    v.getUint16(20, true) === 1 &&
    v.getUint16(22, true) === 1 &&
    v.getUint32(24, true) === WAV_RATE &&
    v.getUint16(34, true) === 16 &&
    v.getUint32(40, true) === wav.byteLength - 44;
  return ok ? new DataView(wav.buffer, wav.byteOffset + 44, wav.byteLength - 44) : null;
}

/** Whether no tenth of a second in it is louder than a quiet room's hiss (about -54 dB). */
export function isSilent(samples: DataView): boolean {
  const n = Math.floor(samples.byteLength / 2);
  const step = WAV_RATE / 10;
  for (let from = 0; from < n; from += step) {
    const to = Math.min(n, from + step);
    let sum = 0;
    for (let i = from; i < to; i++) sum += (samples.getInt16(i * 2, true) / 32768) ** 2;
    if (Math.sqrt(sum / (to - from)) > 0.002) return false;
  }
  return true;
}
