import { readFileFfprobeMeta, runFfmpegConcat } from './ffmpeg';
import { avatarFps, companionPath } from './util/warudo';

const { dirname, join, resolve } = window.require('node:path');
const { link, lstat, rename, unlink } = window.require('node:fs/promises');

export interface WarudoCutRange { start: number, end: number, duration: number }
export interface WarudoCutOutput { path: string, ranges: WarudoCutRange[] }

function concatList(path: string, ranges: WarudoCutRange[], keyframeCut: boolean, rate: number) {
  if (/[\r\n]/.test(path)) throw new Error('Unsupported newline in Warudo filename');
  const file = resolve(path).replaceAll('\'', String.raw`'\''`);
  return ranges.map(({ start, end, duration }) => {
    if (![start, end, duration].every((value) => Number.isFinite(value)) || start < 0 || end <= start || duration <= 0) {
      throw new Error('Invalid Warudo cut range');
    }
    // A lossless gameplay cut may include an earlier keyframe. Use its measured
    // length and round up to the next complete ProRes frame to avoid preroll.
    const sourceLength = duration * rate;
    const from = keyframeCut ? Math.max(0, end - sourceLength) : start;
    const first = Math.ceil((from * avatarFps) - 1e-6) / avatarFps;
    const last = Math.max(first + 1e-6, Math.min(end, first + sourceLength));
    // Explicit durations position each splice on the gameplay timeline, preventing
    // sub-frame rounding errors from accumulating across many cuts.
    return [
      `file 'file:${file}'`,
      `inpoint ${first.toFixed(6)}`,
      `outpoint ${last.toFixed(6)}`,
      `duration ${sourceLength.toFixed(6)}`,
    ].join('\n');
  }).join('\n');
}

function fileError(err: unknown, code: string) {
  return err != null && typeof err === 'object' && 'code' in err && err.code === code;
}

export async function exportWarudoCuts({ path, outputs, keyframeCut, outputPlaybackRate, enableOverwriteOutput, onProgress }: {
  path: string,
  outputs: WarudoCutOutput[],
  keyframeCut: boolean,
  outputPlaybackRate: number,
  enableOverwriteOutput: boolean,
  onProgress: (progress: number) => void,
}): Promise<string[]> {
  if (!Number.isFinite(outputPlaybackRate) || outputPlaybackRate <= 0) throw new Error('Invalid playback rate');
  const reserved = new Set([path, ...outputs.map((output) => output.path)].map((p) => resolve(p).toLowerCase()));
  const targets = outputs.map((output) => {
    const target = companionPath(output.path);
    const key = resolve(target).toLowerCase();
    if (reserved.has(key)) throw new Error(`Conflicting Warudo output: ${target}`);
    reserved.add(key);
    return target;
  });
  const saved: string[] = [];

  async function writeOne(output: WarudoCutOutput, index: number) {
    const target = targets[index]!;
    if (!enableOverwriteOutput) {
      try { await lstat(target); return; } catch (err) { if (!fileError(err, 'ENOENT')) throw err; }
    }
    const totalDuration = output.ranges.reduce((sum, range) => sum + range.duration, 0);
    if (!Number.isFinite(totalDuration) || totalDuration <= 0) throw new Error('Missing gameplay duration');
    const concatTxt = concatList(path, output.ranges, keyframeCut, outputPlaybackRate);
    const temp = join(dirname(target), `.warudo-${crypto.randomUUID()}.part`);
    const ffmpegArgs = [
      // Keep the exact ProRes timestamps. Unused AAC preroll in the original MOV
      // can otherwise offset the first picture. Audio comes from the finished cut.
      '-hide_banner', '-copyts', '-f', 'concat', '-safe', '0', '-protocol_whitelist', 'file,pipe,fd',
      ...(outputPlaybackRate === 1 ? [] : ['-itsscale:v', String(1 / outputPlaybackRate)]),
      '-i', '-', '-i', output.path, '-map', '0:v:0', '-map', '1:a?', '-map_chapters', '-1', '-c', 'copy',
      // Preserve the final fractional frame without decoding or re-encoding.
      '-bsf:v', String.raw`setts=duration=max(1\,if(gt(NEXT_PTS\,PTS)\,NEXT_PTS-PTS\,round(${totalDuration.toFixed(6)}/TB)-PTS))`,
      '-f', 'mov', '-n', temp,
    ];
    let moved = false;
    try {
      await runFfmpegConcat({ ffmpegArgs, concatTxt, totalDuration, onProgress: (p) => onProgress((index + Math.min(1, Math.max(0, p))) / outputs.length) });
      const { streams } = await readFileFfprobeMeta(temp);
      const video = streams.find((stream) => stream.codec_type === 'video');
      if (video?.codec_name !== 'prores' || !video.pix_fmt?.startsWith('yuva')) {
        throw new Error('Missing transparent ProRes video in Warudo export');
      }
      if (enableOverwriteOutput) {
        await rename(temp, target);
        moved = true;
      } else {
        // Atomic create-if-absent on the same volume, even if another export raced us.
        try { await link(temp, target); } catch (err) { if (fileError(err, 'EEXIST')) return; throw err; }
      }
      saved.push(target);
    } finally {
      if (!moved) await unlink(temp).catch((err: unknown) => { if (!fileError(err, 'ENOENT')) console.warn('Warudo temp cleanup failed', err); });
    }
  }

  for (const [index, output] of outputs.entries()) {
    // eslint-disable-next-line no-await-in-loop
    await writeOne(output, index);
    onProgress((index + 1) / outputs.length);
  }
  return saved;
}
