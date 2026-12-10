import { runFfmpeg } from './ffmpeg';
import type { BsfCropParams } from './types';

// Broccocut: encoders pad H.264/HEVC frames to whole blocks and hide the padding with a crop in the stream
// header (e.g. 1080p is stored as 1088 rows with 8 cropped from the bottom). h264_metadata/hevc_metadata
// *replace* that crop instead of adding to it, so the user's crop has to include it.

const fieldValue = (log: string, name: string) => {
  const match = new RegExp(`\\b${name}\\s+[01]+ = (\\d+)`).exec(log);
  return match ? Number(match[1]) : undefined;
};

export function parseHeaderCrop(log: string, codecName: string): BsfCropParams {
  // chroma_format_idc is only written for high profiles, and defaults to 4:2:0
  const chromaFormat = fieldValue(log, 'chroma_format_idc') ?? 1;
  const unitX = chromaFormat === 1 || chromaFormat === 2 ? 2 : 1;
  let unitY = chromaFormat === 1 ? 2 : 1;

  if (codecName === 'h264') {
    if (fieldValue(log, 'frame_cropping_flag') !== 1) return { left: 0, right: 0, top: 0, bottom: 0 };
    // interlaced streams crop in field pairs
    if (fieldValue(log, 'frame_mbs_only_flag') === 0) unitY *= 2;
    return {
      left: (fieldValue(log, 'frame_crop_left_offset') ?? 0) * unitX,
      right: (fieldValue(log, 'frame_crop_right_offset') ?? 0) * unitX,
      top: (fieldValue(log, 'frame_crop_top_offset') ?? 0) * unitY,
      bottom: (fieldValue(log, 'frame_crop_bottom_offset') ?? 0) * unitY,
    };
  }

  if (fieldValue(log, 'conformance_window_flag') !== 1) return { left: 0, right: 0, top: 0, bottom: 0 };
  return {
    left: (fieldValue(log, 'conf_win_left_offset') ?? 0) * unitX,
    right: (fieldValue(log, 'conf_win_right_offset') ?? 0) * unitX,
    top: (fieldValue(log, 'conf_win_top_offset') ?? 0) * unitY,
    bottom: (fieldValue(log, 'conf_win_bottom_offset') ?? 0) * unitY,
  };
}

export async function getHeaderCrop(filePath: string, streamIndex: number, codecName: string) {
  const { stderr } = await runFfmpeg([
    '-hide_banner', '-i', filePath, '-map', `0:${streamIndex}`, '-c', 'copy', '-frames:v', '1', '-bsf:v', 'trace_headers', '-f', 'null', '-',
  ], undefined, { logCli: false });
  return parseHeaderCrop(new TextDecoder().decode(stderr), codecName);
}

/** Adds the crop already in the stream header to the user's crop, so the result is cropped from the visible frame */
export async function getEffectiveBitstreamCrop(filePath: string, streamIndex: number, codecName: string, crop: BsfCropParams): Promise<BsfCropParams> {
  try {
    const existing = await getHeaderCrop(filePath, streamIndex, codecName);
    return {
      left: crop.left + existing.left,
      right: crop.right + existing.right,
      top: crop.top + existing.top,
      bottom: crop.bottom + existing.bottom,
    };
  } catch (err) {
    console.warn('Failed to read header crop', err);
    return crop;
  }
}
