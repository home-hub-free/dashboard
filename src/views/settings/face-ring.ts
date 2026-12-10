/** Place a highlight ring over THE face (`box` = normalized [x,y,w,h] within the
 * image) accounting for the image's `object-fit: contain` letterboxing, so it works
 * for both the review card and the full-image lightbox. Retries once the image
 * loads. Shared so multi-face disambiguation is identical everywhere. Direct style
 * writes — same no-re-render posture as the review card's drag. */
export function positionRing(imgSel: string, ringSel: string, box: number[] | null, retry: () => void) {
  const ring = document.querySelector<HTMLElement>(ringSel);
  if (!ring) return;
  const img = document.querySelector<HTMLImageElement>(imgSel);
  if (!box || box.length !== 4 || !img) {
    ring.style.display = "none";
    return;
  }
  if (!img.complete || !img.naturalWidth) {
    ring.style.display = "none";
    img.addEventListener("load", retry, { once: true });
    return;
  }
  const scale = Math.min(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight);
  const shownWidth = img.naturalWidth * scale, shownHeight = img.naturalHeight * scale;
  const originX = img.offsetLeft + (img.clientWidth - shownWidth) / 2;
  const originY = img.offsetTop + (img.clientHeight - shownHeight) / 2;
  const [faceX, faceY, faceWidth, faceHeight] = box;
  const padX = faceWidth * shownWidth * 0.18, padY = faceHeight * shownHeight * 0.18; // breathing room around the face
  ring.style.left = `${originX + faceX * shownWidth - padX}px`;
  ring.style.top = `${originY + faceY * shownHeight - padY}px`;
  ring.style.width = `${faceWidth * shownWidth + 2 * padX}px`;
  ring.style.height = `${faceHeight * shownHeight + 2 * padY}px`;
  ring.style.display = "block";
}
