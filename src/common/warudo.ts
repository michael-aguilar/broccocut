export const warudoFps = 30;
export const warudoAspect = 16 / 9;
export const playbackWidths = [384, 512, 640, 768, 960, 1280] as const;
export type PlaybackWidth = typeof playbackWidths[number];
export type PreviewQuality = PlaybackWidth | 'native';
