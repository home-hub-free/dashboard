export type FaceAssessment = {
  faceOk: boolean; // a face is present + reasonably framed (only meaningful when hasDetector)
  brightnessOk: boolean;
  hint: string; // live coaching for the user, "" when all good
};

/**
 * One open camera for a whole face-enrollment session. Drives a live <video> preview
 * (so the user actually sees themselves in the oval guide instead of trusting a blind
 * snapshot) and, where the browser supports it, uses the Shape-Detection FaceDetector
 * to confirm a face is in frame before we capture — degrading to a brightness check +
 * manual capture when it isn't available.
 */
export class FaceSession {
  private stream!: MediaStream;
  private video!: HTMLVideoElement;
  private detector: any = null;
  readonly hasDetector: boolean = typeof (window as any).FaceDetector === "function";

  async open(video: HTMLVideoElement): Promise<void> {
    this.video = video;
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    video.srcObject = this.stream;
    video.muted = true;
    (video as any).playsInline = true;
    await video.play().catch(() => {});
    if (this.hasDetector) {
      try {
        this.detector = new (window as any).FaceDetector({ fastMode: true, maxDetectedFaces: 1 });
      } catch {
        this.detector = null;
      }
    }
  }

  /** Coaching read on the current frame: is a face present, is there enough light. */
  async assess(): Promise<FaceAssessment> {
    const brightness = this.brightness();
    const brightnessOk = brightness > 0.18;
    // Without a detector we can't honestly assert the face is framed, so `faceOk`
    // stays false (the oval is a passive guide + manual capture); the brightness
    // coaching below still applies in that mode.
    let faceOk = false;
    let coverageHint = "";
    if (this.detector) {
      try {
        const faces = await this.detector.detect(this.video);
        if (!faces.length) {
          faceOk = false;
        } else {
          const box = faces[0].boundingBox;
          const frac = box.width / (this.video.videoWidth || 1);
          if (frac < 0.22) {
            faceOk = false;
            coverageHint = "Acércate un poco.";
          } else if (frac > 0.85) {
            faceOk = false;
            coverageHint = "Aléjate un poco.";
          } else {
            faceOk = true;
          }
        }
      } catch {
        faceOk = true; // detector hiccup → don't block the user
      }
    }
    let hint = "";
    if (!brightnessOk) hint = "Busca más luz para tu cara.";
    else if (this.detector && !faceOk) hint = coverageHint || "No veo bien tu cara. Céntrala en el óvalo.";
    return { faceOk: faceOk && brightnessOk, brightnessOk, hint };
  }

  /** Average luminance of a downscaled frame, 0..1 — a cheap "is it too dark" gauge. */
  private brightness(): number {
    const element = document.createElement("canvas");
    element.width = 32;
    element.height = 24;
    const context = element.getContext("2d")!;
    try {
      context.drawImage(this.video, 0, 0, element.width, element.height);
    } catch {
      return 1;
    }
    const { data } = context.getImageData(0, 0, element.width, element.height);
    let sum = 0;
    for (let index = 0; index < data.length; index += 4) {
      sum += (data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114) / 255;
    }
    return sum / (data.length / 4);
  }

  /** Snapshot the current preview frame as a JPEG to enroll. */
  capture(): Promise<Blob> {
    const width = this.video.videoWidth || 640;
    const height = this.video.videoHeight || 480;
    const element = document.createElement("canvas");
    element.width = width;
    element.height = height;
    element.getContext("2d")!.drawImage(this.video, 0, 0, width, height);
    return new Promise<Blob>((resolve, reject) =>
      element.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No se pudo tomar la foto"))), "image/jpeg", 0.92),
    );
  }

  close() {
    try {
      this.stream?.getTracks().forEach((track) => track.stop());
    } catch {}
    if (this.video) this.video.srcObject = null;
  }
}
