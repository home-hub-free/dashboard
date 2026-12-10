import { synthesizeSpeech } from "../server/voice";

/** Play Catalina's reply in her real voice (tts-service); fall back to the browser's own
 *  speech synth if the box TTS is down so the conversation never goes silent. Resolves
 *  when playback finishes (or immediately if nothing can speak).
 *
 *  HARD TIMEOUT: speech here is the payoff, never the contract — the enrollment flow
 *  awaits this between script lines, and a phone's speechSynthesis fallback can fail to fire
 *  onend/onerror when the box TTS is down. Race against a
 *  text-scaled timer so a mute/hung voice can only ever cost seconds, not the flow. */
export async function speakHouse(text: string): Promise<void> {
  const ceilingMs = Math.min(12_000, 1500 + text.length * 90);
  await Promise.race([
    (async () => {
      try {
        const blob = await synthesizeSpeech(text);
        if (blob && blob.size > 0) {
          await playBlob(blob);
          return;
        }
      } catch {
        /* fall through to the browser voice */
      }
      await browserSpeak(text);
    })(),
    new Promise<void>((resolve) => setTimeout(resolve, ceilingMs)),
  ]);
}

function playBlob(blob: Blob): Promise<void> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    const done = () => {
      URL.revokeObjectURL(url);
      resolve();
    };
    audio.onended = done;
    audio.onerror = done;
    audio.play().catch(() => done()); // autoplay blocked → don't hang the flow
  });
}

function browserSpeak(text: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const synth = window.speechSynthesis;
      if (!synth) return resolve();
      const utterance = new SpeechSynthesisUtterance(text);
      const es = synth.getVoices().find((voice) => /^es(-|_|$)/i.test(voice.lang));
      if (es) utterance.voice = es;
      utterance.lang = es?.lang || "es-MX";
      utterance.onend = () => resolve();
      utterance.onerror = () => resolve();
      synth.cancel();
      synth.speak(utterance);
    } catch {
      resolve();
    }
  });
}
