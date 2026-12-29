import { warudoAspect, type PreviewQuality } from '../../common/warudo';
import mainApi from './mainApi';
import { avatarFrame, createPlaybackQuality, nativeFrameBox } from './util/warudo';

// The main video is the only clock. At most one request is pending, even when
// dragging the playhead or holding to speed up. Neither audio nor export uses this canvas.
export default function followVideo(video: HTMLVideoElement, canvas: HTMLCanvasElement, path: string, onError: () => void) {
  const context = canvas.getContext('2d')!;
  const { dataset } = canvas;
  const quality = createPlaybackQuality();
  let session = crypto.randomUUID();
  let disposed = false;
  let pending: PreviewQuality | undefined;
  let displayedQuality: PreviewQuality | undefined;
  let displayed = -1;
  let animation = 0;
  let settle: number | undefined;
  let resizeTimer: number | undefined;
  let boxWidth = canvas.getBoundingClientRect().width;

  // Don't restart the decoder on every pointer movement during a drag.
  const observer = new ResizeObserver(() => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => { boxWidth = canvas.getBoundingClientRect().width; }, 150);
  });
  observer.observe(canvas);

  function setCanvasSize(width: number, height: number) {
    if (canvas.width !== width) context.canvas.width = width;
    if (canvas.height !== height) context.canvas.height = height;
  }

  function clearFrame() {
    displayed = -1;
    displayedQuality = undefined;
    context.clearRect(0, 0, canvas.width, canvas.height);
    delete dataset['warudoFrame'];
    delete dataset['warudoQuality'];
  }

  const currentFrame = () => avatarFrame(video.currentTime, video.duration);

  function cancelRequest() {
    const old = session;
    session = crypto.randomUUID();
    pending = undefined;
    quality.reset();
    mainApi.stopWarudoPreview(old).catch((err: unknown) => console.warn('Closing Warudo preview', err));
  }

  function refresh() {
    if (disposed || settle != null || video.seeking || video.readyState < 1) return;
    const still = video.paused || video.ended;
    if (!still && !animation) {
      animation = window.requestAnimationFrame(() => { animation = 0; refresh(); });
    }
    if (pending != null && (pending === 'native') !== still) cancelRequest();
    if (pending != null) return;
    const target = currentFrame();
    // Even the same frame must be fetched again on pause. Keep the last
    // picture on screen until its replacement is ready.
    if (displayed === target && (!still || displayedQuality === 'native')) return;
    const rate = video.playbackRate;
    const mode = still ? 'native' : quality.choose(boxWidth * window.devicePixelRatio, rate);
    if (mode !== displayedQuality) quality.reset();
    pending = mode;
    const id = session;
    const started = performance.now();
    mainApi.readWarudoFrame(id, path, target, mode).then(async (bytes) => {
      if (disposed || session !== id) return;
      const bitmap = mode === 'native' && bytes != null
        ? await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
        : undefined;
      try {
        if (disposed || session !== id) return;
        pending = undefined;
        if (settle != null || video.seeking) return;
        if (still !== (video.paused || video.ended) || (still && target !== currentFrame())) {
          refresh();
          return;
        }
        if (bytes == null) {
          clearFrame();
        } else {
          if (bitmap) {
            const box = nativeFrameBox(bitmap.width, bitmap.height);
            setCanvasSize(box.width, box.height);
            context.clearRect(0, 0, box.width, box.height);
            context.drawImage(bitmap, box.x, box.y);
          } else if (mode !== 'native') {
            setCanvasSize(mode, mode / warudoAspect);
            const rgba = new Uint8ClampedArray(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength);
            context.putImageData(new ImageData(rgba, canvas.width, canvas.height), 0, 0);
            quality.sample(mode, performance.now() - started, rate);
          }
          dataset['warudoFrame'] = String(target);
          dataset['warudoQuality'] = String(mode);
        }
        displayed = target;
        displayedQuality = mode;
      } finally {
        bitmap?.close();
      }
    }).catch((err: unknown) => {
      if (disposed || session !== id) return;
      console.warn('Warudo preview unavailable', err);
      onError();
    });
  }

  function reset() {
    window.cancelAnimationFrame(animation);
    animation = 0;
    window.clearTimeout(settle);
    settle = undefined;
    if (pending != null || displayed >= 0) cancelRequest();
    clearFrame();
  }

  function seek() {
    reset();
    // Coalesce rapid timeline scrubs into one fresh decoder at the final position.
    settle = window.setTimeout(() => { settle = undefined; refresh(); }, 55);
  }

  const triggers = ['loadeddata', 'playing', 'pause', 'timeupdate', 'ratechange', 'ended'];
  for (const name of triggers) video.addEventListener(name, refresh);
  video.addEventListener('seeking', seek);
  video.addEventListener('seeked', seek);
  video.addEventListener('emptied', reset);
  refresh();
  return () => {
    disposed = true;
    observer.disconnect();
    window.clearTimeout(resizeTimer);
    for (const name of triggers) video.removeEventListener(name, refresh);
    video.removeEventListener('seeking', seek);
    video.removeEventListener('seeked', seek);
    video.removeEventListener('emptied', reset);
    reset();
  };
}
