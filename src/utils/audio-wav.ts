// Browser-side WAV encoding for the voice path.
//
// MediaRecorder only emits webm/opus (or ogg), but the voice-pipeline worker reads
// uploads with libsndfile (`soundfile`), which does NOT understand webm — it only
// decodes PCM containers like WAV. So we decode the recording with the Web Audio
// API, downmix + resample to 16 kHz mono (what Whisper wants anyway, and a smaller
// upload), and re-encode a 16-bit PCM WAV before POSTing to /transcribe.

const TARGET_RATE = 16000;

/** Convert a recorded audio Blob (webm/opus/…) into a 16 kHz mono 16-bit WAV Blob. */
export async function blobToWav16k(blob: Blob): Promise<Blob> {
  const arrayBuf = await blob.arrayBuffer();

  const AC: typeof AudioContext =
    (window as any).AudioContext || (window as any).webkitAudioContext;
  const decodeCtx = new AC();
  let decoded: AudioBuffer;
  try {
    decoded = await decodeCtx.decodeAudioData(arrayBuf);
  } finally {
    decodeCtx.close();
  }

  // Resample + downmix to mono via an offline graph (1-channel destination).
  const frames = Math.max(1, Math.ceil(decoded.duration * TARGET_RATE));
  const offline = new OfflineAudioContext(1, frames, TARGET_RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();

  return encodeWav(rendered.getChannelData(0), TARGET_RATE);
}

/** Encode mono float samples as a 16-bit PCM WAV Blob. */
function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (off: number, text: string) => {
    for (let index = 0; index < text.length; index++) view.setUint8(off + index, text.charCodeAt(index));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // format = PCM
  view.setUint16(22, 1, true); // channels = mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate (sampleRate * blockAlign)
  view.setUint16(32, 2, true); // block align (channels * bytesPerSample)
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let off = 44;
  for (let index = 0; index < samples.length; index++, off += 2) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(off, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }

  return new Blob([view], { type: "audio/wav" });
}
