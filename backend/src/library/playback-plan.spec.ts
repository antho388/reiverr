import { describe, expect, it } from 'vitest';
import { buildPlaylist, planPlayback, ProbedMedia } from './playback-plan.js';
import { readProbe } from './transcode.service.js';

const tv = { video: ['h264'], audio: ['aac', 'mp3'], containers: ['mp4'] };
const chrome = {
  video: ['h264', 'vp9', 'av1'],
  audio: ['aac', 'mp3', 'opus', 'flac'],
  containers: ['mp4', 'webm', 'mkv'],
};

const media = (overrides: Partial<ProbedMedia>): ProbedMedia => ({
  format: 'matroska,webm',
  duration: 100,
  video: { codec: 'h264', bitDepth: 8, height: 1080 },
  audio: [{ codec: 'aac', channels: 2, language: 'eng', isDefault: true }],
  ...overrides,
});

describe('planPlayback', () => {
  it('plays a file the device plays as it is', () => {
    expect(planPlayback(media({}), chrome).method).toBe('direct');
  });

  it('converts the video of a codec the device does not decode, 10-bit H.264 included', () => {
    expect(
      planPlayback(
        media({ video: { codec: 'hevc', bitDepth: 10, height: 2160 } }),
        chrome,
      ).method,
    ).toBe('transcode');
    expect(
      planPlayback(
        media({ video: { codec: 'h264', bitDepth: 10, height: 1080 } }),
        chrome,
      ).method,
    ).toBe('transcode');
  });

  it('converts only the audio when the video plays', () => {
    const plan = planPlayback(
      media({
        audio: [{ codec: 'dts', channels: 6, isDefault: true }],
      }),
      chrome,
    );
    expect(plan).toMatchObject({ method: 'remux', reason: 'audio dts' });
  });

  it('puts a container the device does not open in HLS', () => {
    expect(planPlayback(media({}), tv).method).toBe('remux');
    expect(
      planPlayback(media({ format: 'mov,mp4,m4a,3gp,3g2,mj2' }), tv).method,
    ).toBe('direct');
  });

  it('picks the audio of the language of the user, which only HLS can play when it is not the default', () => {
    const plan = planPlayback(
      media({
        audio: [
          { codec: 'aac', channels: 2, language: 'eng', isDefault: true },
          { codec: 'aac', channels: 2, language: 'fre', isDefault: false },
        ],
      }),
      chrome,
      'fr',
    );
    expect(plan).toEqual({
      method: 'remux',
      audioTrack: 1,
      reason: 'audio in the language',
    });
  });
});

describe('buildPlaylist', () => {
  it('lists a segment of every 6 seconds, the last one shorter', () => {
    const lines = buildPlaylist(14).split('\n');
    expect(lines.filter((line) => line.endsWith('.ts'))).toEqual([
      '0.ts',
      '1.ts',
      '2.ts',
    ]);
    expect(lines).toContain('#EXTINF:2.000,');
    expect(lines).toContain('#EXT-X-ENDLIST');
  });
});

describe('readProbe', () => {
  it('reads the bit depth from the pixel format and leaves out cover pictures', () => {
    expect(
      readProbe({
        format: { format_name: 'matroska,webm', duration: '42.5' },
        streams: [
          {
            codec_type: 'video',
            codec_name: 'mjpeg',
            disposition: { attached_pic: 1 },
          },
          {
            codec_type: 'video',
            codec_name: 'hevc',
            pix_fmt: 'yuv420p10le',
            height: 2160,
          },
          {
            codec_type: 'audio',
            codec_name: 'eac3',
            channels: 6,
            tags: { language: 'fre' },
            disposition: { default: 1 },
          },
        ],
      }),
    ).toEqual({
      format: 'matroska,webm',
      duration: 42.5,
      video: { codec: 'hevc', bitDepth: 10, height: 2160 },
      audio: [{ codec: 'eac3', channels: 6, language: 'fre', isDefault: true }],
    });
  });
});
