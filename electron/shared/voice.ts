// What speech to text takes, shared by the contract (and so the preload) and the transcriber.

/** What the recorder may send (MediaRecorder's Opus in WebM or Ogg; WAV and MP4 for other sources). */
export const VOICE_MIME = ['audio/webm', 'audio/ogg', 'audio/wav', 'audio/mp4'] as const;
export type VoiceMime = (typeof VOICE_MIME)[number];

/** OpenAI's limit for one file. */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
