import { describe, expect, it } from 'vitest';

import { avatarFrame, companionPath, createPlaybackQuality, defaultBox, isNvidiaName, nativeFrameBox, placementFromBox, playbackWidth, restoreBox, transformBox } from './warudo';

describe('Warudo companion files', () => {
  it('retains the exact timestamp, sequence and DVR suffix', () => {
    const path = 'D:/Clips/Game A/Game A 2026.01.01 - 12.34.56.07.DVR.mp4';
    expect(isNvidiaName(path)).toBe(true);
    expect(companionPath(path)).toBe('D:/Clips/Game A/Game A 2026.01.01 - 12.34.56.07.DVR - Brocco.mov');
    expect(isNvidiaName(companionPath(path))).toBe(false);
  });

  it('also pairs manual recordings, renamed clips and exported cuts', () => {
    const manual = 'Game 2026.12.28 - 20.02.01.17.MP4';
    expect(isNvidiaName(manual)).toBe(true);
    expect(companionPath(manual)).toBe('Game 2026.12.28 - 20.02.01.17 - Brocco.mov');
    expect(companionPath('a.b/Game A 12.34.56 - recovered.mp4')).toBe('a.b/Game A 12.34.56 - recovered - Brocco.mov');
    expect(isNvidiaName('cut-02.mp4')).toBe(false);
    expect(companionPath('cut-02.mp4')).toBe('cut-02 - Brocco.mov');
  });
});

describe('Warudo timing', () => {
  it('uses absolute time in either direction, including fractional frame boundaries', () => {
    expect(avatarFrame(150.35, 180.35)).toBe(4510);
    expect(avatarFrame(0.015, 180.35)).toBe(0);
    expect(avatarFrame(1 / 30, 180.35)).toBe(1);
    expect(avatarFrame(180.349789, 180.349789)).toBe(5409);
    expect(avatarFrame(0, Number.NaN)).toBe(0);
  });
});

describe('Warudo preview quality', () => {
  it('keeps every source pixel with the avatar on the bottom center, including frames above 720p', () => {
    expect(nativeFrameBox(1280, 676)).toEqual({ width: 1280, height: 720, x: 0, y: 44 });
    expect(nativeFrameBox(720, 720)).toEqual({ width: 1280, height: 720, x: 280, y: 0 });
    expect(nativeFrameBox(1920, 1080)).toEqual({ width: 1920, height: 1080, x: 0, y: 0 });
  });

  it('chooses a bounded playback size based on physical pixels and speed', () => {
    expect(playbackWidth(240, 1)).toBe(384);
    expect(playbackWidth(600, 1)).toBe(640);
    expect(playbackWidth(1048, 1)).toBe(1280);
    expect(playbackWidth(1048, 2)).toBe(768);
    expect(playbackWidth(4000, 1)).toBe(1280);
  });

  it('ignores decoder startup, steps down under sustained load, and recovers with headroom', () => {
    const quality = createPlaybackQuality();
    const read = (ms: number) => quality.sample(quality.choose(1048, 1), ms, 1);
    for (let i = 0; i < 6; i += 1) read(90);
    expect(quality.choose(1048, 1)).toBe(1280);
    read(40);
    read(40);
    expect(quality.choose(1048, 1)).toBe(960);
    expect(quality.choose(400, 1)).toBe(512);
    for (let i = 0; i < 30; i += 1) read(8);
    expect(quality.choose(1048, 1)).toBe(960);
    for (let i = 0; i < 70; i += 1) read(8);
    expect(quality.choose(1048, 1)).toBe(1280);
  });
});

describe('Warudo placement', () => {
  it('stores only shared geometry, even if the input layer includes clip metadata', () => {
    const layer = { x: 0.25, y: 0.5, width: 0.25, height: 0.25, path: 'game - Brocco.mov', videoWidth: 1920, videoHeight: 1080 };
    const placement = placementFromBox(layer);
    expect(placement).toEqual({ centerX: 0.375, bottom: 0.75, height: 0.25 });
    expect(restoreBox(placement, 16 / 9)).toEqual({ x: 0.25, y: 0.5, width: 0.25, height: 0.25 });
  });

  it('keeps the anchor and relative height when the next clip has a different shape', () => {
    const placement = { centerX: 0.52, bottom: 0.96, height: 0.35 };
    for (const aspect of [16 / 9, 9 / 16, 21 / 9]) {
      const box = restoreBox(placement, aspect);
      expect(box.x + box.width / 2).toBeCloseTo(placement.centerX);
      expect(box.y + box.height).toBeCloseTo(placement.bottom);
      expect(box.height).toBeCloseTo(placement.height);
      expect((box.width * aspect) / box.height).toBeCloseTo(16 / 9);
    }
  });

  it('returns to the normal placement on reset or invalid data', () => {
    expect(restoreBox(null, 16 / 9)).toEqual(defaultBox(16 / 9));
    expect(restoreBox({ centerX: 1, bottom: 1, height: -1 }, 16 / 9)).toEqual(defaultBox(16 / 9));
  });

  it.each([16 / 9, 9 / 16, 21 / 9])('maintains the canvas aspect at %f', (aspect) => {
    const box = defaultBox(aspect);
    expect(box.y + box.height).toBeCloseTo(1);
    const resized = transformBox(box, 'nw', -0.08, -0.08);
    expect(resized.width).toBeGreaterThan(box.width);
    expect((resized.width * aspect) / resized.height).toBeCloseTo(16 / 9);
    expect(resized.x + resized.width).toBeCloseTo(box.x + box.width);
    expect(resized.y + resized.height).toBeCloseTo(1);
    const moved = transformBox(resized, 'move', -2, -2);
    expect(moved.y).toBe(0);
    expect(moved.x + moved.width / 2).toBeGreaterThan(0);
    expect(moved.width).toBe(resized.width);
  });
});
