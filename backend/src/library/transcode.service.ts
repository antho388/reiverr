import {
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ChildProcess, execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import {
  buildPlaylist,
  ClientCapabilities,
  planPlayback,
  PlaybackPlan,
  ProbedMedia,
  SEGMENT_SECONDS,
} from './playback-plan.js';

const exec = promisify(execFile);

const SESSIONS_DIRECTORY = path.join(os.tmpdir(), 'reiverr-transcode');
/** A session nobody asked anything of for this long is stopped and its segments deleted */
const IDLE_TIMEOUT = 2 * 60 * 1000;
/** A segment this far after the one ffmpeg writes is waited for; a further one restarts ffmpeg there */
const WAIT_AHEAD = 4;
const SEGMENT_WAIT = 30 * 1000;

/**
 * How H.264 is encoded: on the CPU (`libx264`) unless `TRANSCODE_HWACCEL`
 * names a hardware encoder the container can reach: `vaapi` (Intel and AMD,
 * with /dev/dri) or `nvenc` (NVIDIA)
 */
const HWACCEL = (process.env.TRANSCODE_HWACCEL ?? 'none').toLowerCase();
const VAAPI_DEVICE =
  process.env.TRANSCODE_VAAPI_DEVICE ?? '/dev/dri/renderD128';

interface Session {
  id: string;
  filePath: string;
  plan: PlaybackPlan;
  media: ProbedMedia;
  directory: string;
  ffmpeg?: ChildProcess;
  /** The segment the running ffmpeg started at */
  startSegment: number;
  lastUsed: number;
}

export interface PlaybackDecision {
  method: PlaybackPlan['method'];
  /** For `remux` and `transcode`, the HLS session to play from */
  sessionId?: string;
  reason?: string;
}

/**
 * Plays a file on a client that cannot play it as it is: the file is probed
 * with ffprobe, `planPlayback` says what the client needs, and a session
 * serves it as HLS, a VOD playlist of every segment, whose segments ffmpeg
 * writes on demand. A segment far from the one ffmpeg writes (a seek)
 * restarts ffmpeg there, so playback can start and seek anywhere.
 */
@Injectable()
export class TranscodeService implements OnApplicationShutdown {
  private readonly logger = new Logger(TranscodeService.name);
  private readonly sessions = new Map<string, Session>();
  private readonly probes = new Map<
    string,
    { mtimeMs: number; media: ProbedMedia }
  >();
  private readonly sweeper = setInterval(
    () => void this.stopIdleSessions(),
    30 * 1000,
  ).unref();

  async decide(
    filePath: string,
    capabilities: ClientCapabilities,
    language?: string,
  ): Promise<PlaybackDecision> {
    const media = await this.probe(filePath);
    const plan = planPlayback(media, capabilities, language);
    if (plan.method === 'direct') return { method: 'direct' };

    const id = randomUUID();
    const directory = path.join(SESSIONS_DIRECTORY, id);
    await mkdir(directory, { recursive: true });
    this.sessions.set(id, {
      id,
      filePath,
      plan,
      media,
      directory,
      startSegment: -1,
      lastUsed: Date.now(),
    });
    this.logger.log(
      `${plan.method} ${path.basename(filePath)}: ${plan.reason ?? ''}`,
    );

    return { method: plan.method, sessionId: id, reason: plan.reason };
  }

  getPlaylist(sessionId: string): string {
    const session = this.getSession(sessionId);
    return buildPlaylist(session.media.duration);
  }

  /** The path of a written segment, once ffmpeg has written it whole */
  async getSegment(sessionId: string, index: number): Promise<string> {
    const session = this.getSession(sessionId);
    const count = Math.ceil(session.media.duration / SEGMENT_SECONDS);
    if (!Number.isInteger(index) || index < 0 || index >= count) {
      throw new NotFoundException('No such segment');
    }

    if (await this.isWritten(session, index))
      return this.segmentPath(session, index);

    const written = await this.lastWritten(session);
    const running = session.ffmpeg && session.ffmpeg.exitCode === null;
    const coming =
      running &&
      index >= session.startSegment &&
      index <= Math.max(written, session.startSegment) + WAIT_AHEAD;
    if (!coming) this.start(session, index);

    const deadline = Date.now() + SEGMENT_WAIT;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (await this.isWritten(session, index)) {
        return this.segmentPath(session, index);
      }
      if (session.ffmpeg?.exitCode !== null && session.ffmpeg?.exitCode !== 0) {
        throw new Error('ffmpeg stopped');
      }
    }
    throw new Error('The segment was not ready in time');
  }

  async stop(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.sessions.delete(sessionId);
    session.ffmpeg?.kill('SIGKILL');
    await rm(session.directory, { recursive: true, force: true });
  }

  async onApplicationShutdown(): Promise<void> {
    clearInterval(this.sweeper);
    await Promise.all([...this.sessions.keys()].map((id) => this.stop(id)));
  }

  private getSession(sessionId: string): Session {
    const session = this.sessions.get(sessionId);
    if (!session) throw new NotFoundException('Playback session not found');
    session.lastUsed = Date.now();
    return session;
  }

  private segmentPath(session: Session, index: number) {
    return path.join(session.directory, `${index}.ts`);
  }

  /** ffmpeg lists a segment in its own playlist once it has closed it */
  private async isWritten(session: Session, index: number): Promise<boolean> {
    const listed = await readFile(
      path.join(session.directory, 'ffmpeg.m3u8'),
      'utf8',
    ).catch(() => '');
    return listed.split('\n').includes(`${index}.ts`);
  }

  private async lastWritten(session: Session): Promise<number> {
    const listed = await readFile(
      path.join(session.directory, 'ffmpeg.m3u8'),
      'utf8',
    ).catch(() => '');
    const indexes = listed
      .split('\n')
      .filter((line) => /^\d+\.ts$/.test(line))
      .map((line) => Number.parseInt(line, 10));
    return indexes.length ? Math.max(...indexes) : -1;
  }

  private start(session: Session, index: number): void {
    session.ffmpeg?.kill('SIGKILL');
    session.startSegment = index;
    const start = index * SEGMENT_SECONDS;
    const args = ffmpegArgs(session, start, index);
    const ffmpeg = spawn('ffmpeg', args, {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let errors = '';
    ffmpeg.stderr.on('data', (chunk: Buffer) => {
      errors = (errors + chunk.toString()).slice(-2000);
    });
    ffmpeg.on('exit', (code, signal) => {
      if (code && signal !== 'SIGKILL') {
        this.logger.error(`ffmpeg stopped with code ${code}: ${errors.trim()}`);
      }
    });
    ffmpeg.on('error', (error) =>
      this.logger.error(`ffmpeg could not start: ${error.message}`),
    );
    session.ffmpeg = ffmpeg;
  }

  private async stopIdleSessions() {
    const now = Date.now();
    for (const session of this.sessions.values()) {
      if (now - session.lastUsed > IDLE_TIMEOUT) await this.stop(session.id);
    }
  }

  /** What ffprobe tells of a file, kept until the file changes */
  private async probe(filePath: string): Promise<ProbedMedia> {
    const { mtimeMs } = await stat(filePath);
    const known = this.probes.get(filePath);
    if (known?.mtimeMs === mtimeMs) return known.media;

    const { stdout } = await exec(
      'ffprobe',
      ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', filePath],
      { maxBuffer: 16 * 1024 * 1024 },
    ).catch((error: NodeJS.ErrnoException) => {
      throw new Error(
        error.code === 'ENOENT'
          ? 'ffprobe is not installed on the server'
          : `ffprobe could not read the file: ${error.message}`,
      );
    });
    const media = readProbe(JSON.parse(stdout));
    this.probes.set(filePath, { mtimeMs, media });
    return media;
  }
}

interface FfprobeOutput {
  format?: { format_name?: string; duration?: string };
  streams?: {
    codec_type?: string;
    codec_name?: string;
    pix_fmt?: string;
    bits_per_raw_sample?: string;
    profile?: string;
    height?: number;
    channels?: number;
    tags?: { language?: string };
    disposition?: { default?: number; attached_pic?: number };
  }[];
}

export function readProbe(output: FfprobeOutput): ProbedMedia {
  const streams = output.streams ?? [];
  const video = streams.find(
    (stream) =>
      stream.codec_type === 'video' && !stream.disposition?.attached_pic,
  );
  const bitDepth =
    Number(video?.bits_per_raw_sample) ||
    (/(10|12)(le|be)$/.test(video?.pix_fmt ?? '') ||
    /10|main 10/i.test(video?.profile ?? '')
      ? 10
      : 8);

  return {
    format: output.format?.format_name ?? '',
    duration: Number(output.format?.duration) || 0,
    video: video && {
      codec: video.codec_name ?? '',
      bitDepth,
      height: video.height ?? 0,
    },
    audio: streams
      .filter((stream) => stream.codec_type === 'audio')
      .map((stream) => ({
        codec: stream.codec_name ?? '',
        channels: stream.channels ?? 2,
        language: stream.tags?.language,
        isDefault: !!stream.disposition?.default,
      })),
  };
}

/**
 * The ffmpeg command of a session from a segment on. Timestamps stay those
 * of the file (`-copyts`), so that segments written by different runs fit
 * together, and keyframes are forced on segment boundaries when the video
 * is encoded, which keeps every segment `SEGMENT_SECONDS` long, as the
 * playlist says.
 */
function ffmpegArgs(session: Session, start: number, index: number): string[] {
  const { plan, media, filePath, directory } = session;
  const transcode = plan.method === 'transcode';
  // prettier-ignore
  const input = [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    ...(transcode && HWACCEL === 'vaapi' ? ['-vaapi_device', VAAPI_DEVICE] : []),
    '-ss', String(start),
    '-i', filePath,
    '-copyts', '-avoid_negative_ts', 'disabled',
    '-map', '0:v:0', '-map', `0:a:${plan.audioTrack}?`,
    '-sn', '-dn',
  ];
  const height = Math.min(media.video?.height || 1080, 1080);
  // prettier-ignore
  const video = !transcode
    ? ['-c:v', 'copy']
    : [
        ...encoder(height),
        '-force_key_frames', `expr:gte(t,${start}+n_forced*${SEGMENT_SECONDS})`,
      ];
  // prettier-ignore
  const audio = ['-c:a', 'aac', '-ac', '2', '-b:a', '192k'];
  // prettier-ignore
  const output = [
    '-f', 'hls',
    '-hls_time', String(SEGMENT_SECONDS),
    '-hls_list_size', '0',
    '-hls_segment_type', 'mpegts',
    '-start_number', String(index),
    '-hls_segment_filename', path.join(directory, '%d.ts'),
    path.join(directory, 'ffmpeg.m3u8'),
  ];
  return [...input, ...video, ...audio, ...output];
}

function encoder(height: number): string[] {
  // prettier-ignore
  switch (HWACCEL) {
    case 'vaapi':
      return [
        '-vf', `format=nv12,hwupload,scale_vaapi=w=-2:h=${height}`,
        '-c:v', 'h264_vaapi', '-qp', '23',
      ];
    case 'nvenc':
      return [
        '-vf', `scale=-2:${height}`,
        '-c:v', 'h264_nvenc', '-preset', 'p4', '-cq', '23', '-pix_fmt', 'yuv420p',
      ];
    default:
      return [
        '-vf', `scale=-2:${height}`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
        '-maxrate', '12M', '-bufsize', '24M',
        '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.1',
        '-sc_threshold', '0',
      ];
  }
}
