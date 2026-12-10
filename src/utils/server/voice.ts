import { getToken } from "../auth";
import { ttsServer, speakerServer, headers } from "./base";

/**
 * Enroll a voice sample for the signed-in member. The speaker-id service validates
 * the bearer token against the hub (`/auth/me`) and enrolls for THAT user — you can
 * only enroll yourself. Returns the running sample count. The audio rides the page's
 * secure context (same nginx origin), so the mic + multipart POST need no CORS.
 */
export async function enrollVoiceprint(wav: Blob): Promise<{ samples: number }> {
  const token = getToken();
  const form = new FormData();
  form.append("audio", wav, "enroll.wav");
  const res = await fetch(speakerServer + "enroll", {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    body: form,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.detail || data?.error || `No se pudo registrar la voz (${res.status})`);
  }
  const data = await res.json();
  return { samples: Number(data?.samples ?? 0) };
}

/** Delete the signed-in member's voiceprint profile. */
export async function forgetVoiceprint(): Promise<void> {
  const token = getToken();
  const res = await fetch(speakerServer + "forget", {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (!res.ok) throw new Error(`No se pudo olvidar la voz (${res.status})`);
}

/**
 * Whether the voiceprint feature is available — i.e. the speaker-id service is
 * running + routed. The dashboard shows the "Enroll my voice" control only when
 * this is true, so toggling the service (or `SPEAKER_ID_ENABLED`) flips the UI with
 * no rebuild. A build-time `VITE_SPEAKER_ENABLED=false` hard-disables it.
 */
export async function speakerAvailable(): Promise<boolean> {
  if ((import.meta as any).env?.VITE_SPEAKER_ENABLED === "false") return false;
  try {
    const res = await fetch(speakerServer + "health");
    if (!res.ok) return false;
    const data = await res.json().catch(() => ({}));
    return !!data?.ok;
  } catch {
    return false;
  }
}

/** How many voice samples the given user has enrolled (0 if none / service down). */
export async function getVoiceprintSamples(userId: string): Promise<number> {
  try {
    const res = await fetch(speakerServer + "profiles");
    if (!res.ok) return 0;
    const data = await res.json();
    const mine = (data?.profiles || []).find((profile: any) => profile.user_id === userId);
    return mine ? Number(mine.samples) : 0;
  } catch {
    return 0;
  }
}

/** Synthesize speech (tts-service) and return an audio blob for in-browser playback. */
export async function synthesizeSpeech(text: string): Promise<Blob> {
  const res = await fetch(ttsServer + "tts", {
    method: "POST",
    headers,
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error(`No se pudo generar la voz (${res.status})`);
  return res.blob();
}
