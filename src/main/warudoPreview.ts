import { isAbsolute } from 'node:path';

import { playbackWidths, type PreviewQuality, type PlaybackWidth } from '../common/warudo.js';
import { createWarudoPreviewProcess, createWarudoStillProcess } from './ffmpeg.js';


// A pipe chunk can end anywhere within a frame. Pull only when the renderer asks,
// letting the pipe limit FFmpeg's read-ahead while the player is paused.
async function* rawFrames(stdout: AsyncIterable<Uint8Array>, frameSize: number) {
  let pixels = new Uint8Array(frameSize);
  let offset = 0;
  for await (const chunk of stdout) {
    let cursor = 0;
    while (cursor < chunk.length) {
      const size = Math.min(chunk.length - cursor, frameSize - offset);
      pixels.set(chunk.subarray(cursor, cursor + size), offset);
      cursor += size;
      offset += size;
      if (offset === frameSize) {
        yield pixels;
        pixels = new Uint8Array(frameSize);
        offset = 0;
      }
    }
  }
  if (offset !== 0) throw new Error('Incomplete Warudo preview frame');
}

function startDecoder(session: string, path: string, frame: number, width: PlaybackWidth) {
  const controller = new AbortController();
  const { process, frameSize } = createWarudoPreviewProcess(path, frame, width, controller.signal);
  // Observe failures immediately, including when no read is pending. On EOF we
  // need the exit status to distinguish a malformed movie from a short one.
  const done = process.then(() => undefined, (error: unknown) => ({ error }));
  const frames = rawFrames(process.stdout, frameSize);
  const cancel = () => {
    controller.abort();
    process.stdout.destroy();
  };
  return { session, path, width, frames, done, cancel, busy: false, nextFrame: frame };
}

// Broccocut owns one main window. Keep the preview independent of export jobs.
interface Still { session: string, cancel: () => void, done: Promise<unknown> }
let active: ReturnType<typeof startDecoder> | Still | undefined;
let idleTimer: NodeJS.Timeout | undefined;

export function closeWarudoPreview() {
  clearTimeout(idleTimer);
  active?.cancel();
  active = undefined;
}

export async function stopWarudoPreview(session: string): Promise<void> {
  if (!active || active.session !== session) return;
  const { done } = active;
  closeWarudoPreview();
  await done;
}

export async function readWarudoFrame(session: string, path: string, frame: number, quality: PreviewQuality): Promise<Uint8Array | null> {
  if (!session || !isAbsolute(path) || !path.toLowerCase().endsWith(' - brocco.mov') || !Number.isSafeInteger(frame) || frame < 0
    || (quality !== 'native' && !playbackWidths.includes(quality))) {
    throw new Error('Invalid Warudo preview request');
  }

  clearTimeout(idleTimer);
  if (quality === 'native') {
    closeWarudoPreview();
    const controller = new AbortController();
    const process = createWarudoStillProcess(path, frame, controller.signal);
    const still = { session, cancel: () => controller.abort(), done: process.catch(() => undefined) };
    active = still;
    try {
      const { stdout } = await process;
      return active === still && stdout.length > 0 ? stdout : null;
    } catch (err) {
      if (active !== still) return null;
      throw err;
    } finally {
      if (active === still) active = undefined;
    }
  }
  let decoder = active && 'frames' in active ? active : undefined;
  if (!decoder || decoder.width !== quality || decoder.busy || decoder.session !== session || decoder.path !== path || frame < decoder.nextFrame || frame - decoder.nextFrame > 12) {
    closeWarudoPreview();
    decoder = startDecoder(session, path, frame, quality);
    active = decoder;
  }

  decoder.busy = true;
  const timeout = setTimeout(decoder.cancel, 10000);
  try {
    for (;;) {
      // Consume skipped frames in order when playback falls a few frames behind.
      // eslint-disable-next-line no-await-in-loop
      const result = await decoder.frames.next();
      if (decoder !== active) return null;
      if (result.done) {
        // eslint-disable-next-line no-await-in-loop
        const failure = await decoder.done;
        if (failure) throw failure.error;
        if (decoder === active) closeWarudoPreview();
        return null;
      }
      decoder.nextFrame += 1;
      if (decoder.nextFrame > frame) {
        idleTimer = setTimeout(closeWarudoPreview, 3000);
        return result.value;
      }
    }
  } catch (err) {
    if (decoder !== active) return null;
    closeWarudoPreview();
    throw err;
  } finally {
    clearTimeout(timeout);
    decoder.busy = false;
  }
}
