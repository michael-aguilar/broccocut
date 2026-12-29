import type { WarudoOverlaySettings } from '../../../common/types';
import { playbackWidths, warudoAspect, warudoFps, type PlaybackWidth } from '../../../common/warudo';

export interface WarudoBox { x: number, y: number, width: number, height: number }
export interface WarudoLayer extends WarudoBox { path: string, videoWidth: number, videoHeight: number }

export const avatarFps = warudoFps;

// Preserve every source pixel. Use the same bottom-aligned 16:9 area as the
// playback and export filters, with transparent margins outside the MOV.
export function nativeFrameBox(width: number, height: number) {
  const unit = Math.ceil(Math.max(width / 16, height / 9));
  return { width: unit * 16, height: unit * 9, x: Math.floor((unit * 16 - width) / 2), y: unit * 9 - height };
}

export function playbackWidth(physicalWidth: number, rate: number): PlaybackWidth {
  const target = physicalWidth / Math.sqrt(Math.max(1, Math.abs(rate)));
  return playbackWidths.find((width) => width >= target) ?? 1280;
}

// Only count steady-state reads. Opening a new FFmpeg pipe is much slower than
// reading the next frame and shouldn't penalize seeks, resumes or tier changes.
export function createPlaybackQuality() {
  let ceiling = playbackWidths.length - 1;
  let slow = 0;
  let fast = 0;
  let warmup = 3;

  function reset() {
    slow = 0;
    fast = 0;
    warmup = 3;
  }

  function sample(width: PlaybackWidth, elapsed: number, rate: number) {
    if (warmup > 0) { warmup -= 1; return; }
    const budget = 1000 / (avatarFps * Math.max(1, Math.abs(rate)));
    slow = elapsed > budget * 0.8 ? slow + 1 : Math.max(0, slow - 1);
    fast = elapsed < budget * 0.45 ? fast + 1 : Math.max(0, fast - 3);
    const index = playbackWidths.indexOf(width);
    if (slow >= 5 && index > 0) {
      ceiling = index - 1;
      reset();
    } else if (fast >= 90 && index === ceiling && ceiling < playbackWidths.length - 1) {
      ceiling += 1;
      reset();
    }
  }

  function choose(physicalWidth: number, rate: number): PlaybackWidth {
    const requested = playbackWidth(physicalWidth, rate);
    return playbackWidths[Math.min(ceiling, playbackWidths.indexOf(requested))]!;
  }

  return { choose, reset, sample };
}

// Replay keeps the full stem, including the sequence number and any .DVR.
// Never guess by date or silently pair a different take in the same folder.
export function companionPath(path: string) {
  return `${path.replace(/\.[^./\\]+$/, '')} - Brocco.mov`;
}

export function isNvidiaName(path: string) {
  return /(?:\.DVR| \d{4}\.\d\d\.\d\d - \d\d\.\d\d\.\d\d\.\d+)\.mp4$/i.test(path);
}

export function avatarFrame(time: number, duration: number) {
  const frame = Math.max(0, Math.floor(time * avatarFps + 1e-6));
  return Number.isFinite(duration) && duration > 0 ? Math.min(frame, Math.max(0, Math.round(duration * avatarFps) - 1)) : frame;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

// Coordinates are fractions of the displayed video, excluding letterbox bars.
// The center of the avatar remains reachable even with transparent side margins offscreen.
export function positionBox(box: WarudoBox): WarudoBox {
  return {
    ...box,
    x: clamp(box.x, -0.35 * box.width, 1 - 0.65 * box.width),
    y: clamp(box.y, 0, 1 - box.height),
  };
}

export function defaultBox(aspect: number): WarudoBox {
  const ratio = warudoAspect / aspect;
  const height = Math.min(0.39, 0.72 / ratio);
  const width = height * ratio;
  return positionBox({ x: 1 - width, y: 1 - height, width, height });
}

// Save only the bottom center and relative height. A drag may give us an
// entire layer, including its source path, which never belongs in preferences.
export function placementFromBox({ x, y, width, height }: WarudoBox) {
  return { centerX: x + width / 2, bottom: y + height, height };
}

export function restoreBox(placement: WarudoOverlaySettings['placement'], aspect: number): WarudoBox {
  if (!placement) return defaultBox(aspect);
  const { centerX, bottom, height: savedHeight } = placement;
  if (![centerX, bottom, savedHeight].every((value) => Number.isFinite(value)) || savedHeight <= 0) return defaultBox(aspect);
  const ratio = warudoAspect / aspect;
  const height = Math.min(savedHeight, 1, 2 / ratio);
  const width = height * ratio;
  return positionBox({ x: centerX - width / 2, y: bottom - height, width, height });
}

export type Handle = 'nw' | 'ne' | 'sw' | 'se' | 'move';

export function transformBox(box: WarudoBox, handle: Handle, dx: number, dy: number): WarudoBox {
  if (handle === 'move') return positionBox({ ...box, x: box.x + dx, y: box.y + dy });
  const west = handle.endsWith('w');
  const north = handle.startsWith('n');
  const sx = (west ? -dx : dx) / box.width;
  const sy = (north ? -dy : dy) / box.height;
  const scale = clamp(1 + (Math.abs(sx) > Math.abs(sy) ? sx : sy), 0.09 / box.height, Math.min(1 / box.height, 2 / box.width));
  const width = box.width * scale;
  const height = box.height * scale;
  return positionBox({ x: west ? box.x + box.width - width : box.x, y: north ? box.y + box.height - height : box.y, width, height });
}
