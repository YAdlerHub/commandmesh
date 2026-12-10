import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';

const GIF_LIMIT_BYTES = 4.5 * 1024 * 1024; // GitHub inlines images reliably below ~5 MB.

const LADDER = [
  { fps: 10, width: 960, colors: 96 },
  { fps: 8, width: 880, colors: 80 },
  { fps: 8, width: 800, colors: 64 },
  { fps: 6, width: 720, colors: 48 },
] as const;

export interface EncodedClip {
  file: string;
  bytes: number;
  settings: string;
}

/**
 * Cuts one chapter out of the finished MP4 as a GIF that fits GitHub's inline limit. Chapters are
 * kept short on purpose: a reviewer should be able to watch one workflow at a time.
 */
export function encodeGifClip(
  mp4: string,
  outFile: string,
  startSeconds: number,
  durationSeconds: number,
): EncodedClip {
  let used = '';
  for (const { fps, width, colors } of LADDER) {
    const filter =
      `fps=${fps},scale=${width}:-1:flags=lanczos,split[s0][s1];` +
      `[s0]palettegen=max_colors=${colors}:stats_mode=diff[p];` +
      `[s1][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`;
    ffmpeg([
      '-ss',
      startSeconds.toFixed(2),
      '-t',
      durationSeconds.toFixed(2),
      '-i',
      mp4,
      '-vf',
      filter,
      '-loop',
      '0',
      outFile,
    ]);
    used = `${fps}fps ${width}px ${colors} colours`;
    if (statSync(outFile).size <= GIF_LIMIT_BYTES) break;
  }
  const bytes = statSync(outFile).size;
  if (bytes > GIF_LIMIT_BYTES) {
    throw new Error(
      `Clip ${outFile} is ${(bytes / 1048576).toFixed(1)} MB at the lowest setting (${used}); split the chapter.`,
    );
  }
  return { file: outFile, bytes, settings: used };
}

export interface EncodedMedia {
  mp4: string;
  /** Absent when the scenario is split into chapter clips instead of one whole-video GIF. */
  gif: string | undefined;
  mp4Bytes: number;
  gifBytes: number;
  gifSettings: string;
  durationSeconds: number;
}

function ffmpeg(args: string[]): void {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
}

function probeDuration(file: string): number {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
    { encoding: 'utf8' },
  );
  return Number.parseFloat(out.trim());
}

/**
 * Encodes a Playwright .webm into a faststart H.264 MP4 and an optimised GIF. The GIF is shrunk
 * step by step until it fits GitHub's inline limit; if it never fits, we fail loudly so the
 * scenario gets shortened instead of shipping a recording that will not render on the PR page.
 */
export function encodeVideo(
  webm: string,
  outDir: string,
  name: string,
  trimStartSeconds: number,
  options: { gif: boolean } = { gif: true },
): EncodedMedia {
  const mp4 = join(outDir, `${name}.mp4`);
  const gif = join(outDir, `${name}.gif`);
  const trim = ['-ss', trimStartSeconds.toFixed(2)];

  ffmpeg([
    ...trim,
    '-i',
    webm,
    '-c:v',
    'libx264',
    '-preset',
    'slow',
    '-crf',
    '27',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-an',
    mp4,
  ]);

  if (!options.gif) {
    return {
      mp4,
      gif: undefined,
      mp4Bytes: statSync(mp4).size,
      gifBytes: 0,
      gifSettings: '',
      durationSeconds: probeDuration(mp4),
    };
  }

  let used = '';
  for (const { fps, width, colors } of LADDER) {
    const filter =
      `fps=${fps},scale=${width}:-1:flags=lanczos,split[s0][s1];` +
      `[s0]palettegen=max_colors=${colors}:stats_mode=diff[p];` +
      `[s1][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`;
    ffmpeg([...trim, '-i', webm, '-vf', filter, '-loop', '0', gif]);
    used = `${fps}fps ${width}px ${colors} colours`;
    if (statSync(gif).size <= GIF_LIMIT_BYTES) break;
  }
  const gifBytes = statSync(gif).size;
  if (gifBytes > GIF_LIMIT_BYTES) {
    throw new Error(
      `GIF is ${(gifBytes / 1048576).toFixed(1)} MB even at the lowest setting (${used}); shorten the scenario.`,
    );
  }

  return {
    mp4,
    gif,
    mp4Bytes: statSync(mp4).size,
    gifBytes,
    gifSettings: used,
    durationSeconds: probeDuration(mp4),
  };
}

/** Lossless-looking PNG shrink for flat UI: quantise to 256 colours and strip metadata. */
export function optimisePng(file: string): void {
  try {
    execFileSync('convert', [
      file,
      '-colors',
      '256',
      '-strip',
      '-define',
      'png:compression-level=9',
      file,
    ]);
  } catch {
    /* ImageMagick unavailable: keep the original PNG. */
  }
}
