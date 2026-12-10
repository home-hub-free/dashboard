/**
 * The printer sheet's camera: an <img> attached imperatively into an unbound
 * container (a bound :src would be re-set on re-render and restart the MJPEG stream).
 */
import { printerCamUrl, printerGet } from "../../../utils/server/printer";

export class PrinterCamera {
  private retry: ReturnType<typeof setTimeout> | null = null;

  /** `stillOpen`: whether the sheet of this printer is still the one on screen. */
  constructor(private id: string, private stillOpen: () => boolean) {}

  private image = () => document.querySelector("#printer-cam img") as HTMLImageElement | null;

  private restart = () => {
    const image = this.image();
    if (!image || !this.stillOpen() || document.visibilityState !== "visible") return;
    image.src = `${printerCamUrl(this.id, "stream")}?t=${Date.now()}`;
  };

  private onVisible = () => {
    if (document.visibilityState === "visible") this.restart();
  };

  /** Whether the printer has a camera at all. */
  async exists(): Promise<boolean> {
    try {
      await printerGet(this.id, "camera");
      return true;
    } catch {
      return false;
    }
  }

  /** Put the stream in the sheet. A stream that drops (the phone slept, the wifi
   * blinked) is never resumed by the browser: start it again after an error and
   * whenever the page comes back to the front. */
  mount() {
    const mount = document.getElementById("printer-cam");
    if (!mount || mount.querySelector("img")) return;
    const image = document.createElement("img");
    image.alt = "";
    image.onerror = () => {
      mount.classList.add("cam-dead");
      if (this.retry) clearTimeout(this.retry);
      this.retry = setTimeout(this.restart, 3000);
    };
    image.onload = () => mount.classList.remove("cam-dead");
    image.src = printerCamUrl(this.id, "stream");
    mount.appendChild(image);
    document.addEventListener("visibilitychange", this.onVisible);
  }

  unmount() {
    document.removeEventListener("visibilitychange", this.onVisible);
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    const image = this.image();
    if (!image) return;
    image.onerror = null;
    image.src = ""; // drops the stream connection; the camera stops when nobody watches
    image.remove();
  }
}
