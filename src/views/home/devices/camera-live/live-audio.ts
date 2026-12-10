/** Live sound in the camera lightbox: an hls.js player over the recorder's live tee. */
import { getOverlayData, updateOverlayData } from "../../../../components/overlay-modal/overlay-modal";
import { visionHlsUrl } from "../../../../utils/server-handler";
import { LiveView, liveVideo, oops, whenRendered } from "./live.state";

export function stopLiveAudio(view: LiveView) {
  view.hlsPlayer?.destroy();
  view.hlsPlayer = null;
  const element = liveVideo();
  if (element) {
    element.removeAttribute("src"); // native-HLS path (Safari): drop the stream
    element.load();
  }
}

/** Attach hls.js to the element. Hugs the live edge a little tighter than default
 * (2×2s target segments ≈ 4s behind) — this view trades a few seconds of delay for sound. */
async function playThroughHls(view: LiveView, element: HTMLVideoElement, url: string) {
  const { default: Hls } = await import("hls.js");
  if (!Hls.isSupported()) {
    oops("Este navegador no puede reproducir el sonido");
    return;
  }
  const hls = new Hls({ liveSyncDurationCount: 2, enableWorker: true });
  hls.on(Hls.Events.ERROR, (_event: unknown, info: any) => {
    if (!info?.fatal) return;
    oops("Se cortó el sonido: la vista sigue sin audio");
    stopLiveAudio(view);
    const live = getOverlayData();
    if (live?.audio) updateOverlayData({ ...live, audio: false });
  });
  hls.loadSource(url);
  hls.attachMedia(element);
  view.hlsPlayer = hls;
  element.play().catch(() => undefined);
}

/** Start the sound on the <video> the `:if` just created. */
export async function startLiveAudio(view: LiveView) {
  const element = await whenRendered(liveVideo);
  if (!element) return;
  const url = visionHlsUrl(view.device.id);
  element.muted = false;
  if (element.canPlayType("application/vnd.apple.mpegurl")) {
    element.src = url; // iOS/macOS Safari: native HLS (hls.js is unsupported there)
    element.play().catch(() => undefined);
    return;
  }
  await playThroughHls(view, element, url);
}

/** Sound toggle: flip the blob first (the :if swaps <img> ↔ <video>), then
 * attach the player to the freshly-created element. */
export function toggleAudio(view: LiveView, data: any) {
  if (data.audio) {
    stopLiveAudio(view);
    updateOverlayData({ ...data, audio: false });
    return;
  }
  updateOverlayData({ ...data, audio: true });
  startLiveAudio(view).catch(() => {
    oops("No se pudo iniciar el sonido");
    stopLiveAudio(view);
    updateOverlayData({ ...getOverlayData(), audio: false });
  });
}
