/**
 * What a client says it plays, as the frontend finds out from its media
 * element: video codecs (`h264`, `hevc`, `hevc10` for 10-bit HEVC, `vp9`,
 * `av1`), audio codecs (`aac`, `ac3`, `eac3`, `mp3`, `opus`, `flac`, ...)
 * and containers (`mp4`, `mkv`, `webm`)
 *
 * @example
 * { video: ['h264'], audio: ['aac', 'mp3'], containers: ['mp4'] }
 */
export interface ClientCapabilities {
  video: string[];
  audio: string[];
  containers: string[];
}

/** What ffprobe tells of a file, of what the plan reads */
export interface ProbedMedia {
  /** As ffprobe names the format, e.g. `matroska,webm` or `mov,mp4,m4a,3gp,3g2,mj2` */
  format: string;
  /** Seconds */
  duration: number;
  video?: { codec: string; bitDepth: number; height: number };
  /** In the order of the file, with the default track marked */
  audio: {
    codec: string;
    channels: number;
    language?: string;
    isDefault: boolean;
  }[];
}

/**
 * - `direct`: the file as it is
 * - `remux`: the video as it is, the audio converted to AAC, in HLS
 * - `transcode`: the video converted to H.264 too, in HLS
 */
export type PlaybackMethod = 'direct' | 'remux' | 'transcode';

export interface PlaybackPlan {
  method: PlaybackMethod;
  /** The audio track to play, by its position among the audio tracks */
  audioTrack: number;
  /** Why the file is not played as it is, for the logs and the player */
  reason?: string;
}

/** ISO 639-1 to the ISO 639-2 codes that files tag their tracks with */
const LANGUAGE_TAGS: Record<string, string[]> = {
  fr: ['fre', 'fra', 'fr'],
  en: ['eng', 'en'],
  de: ['ger', 'deu', 'de'],
  it: ['ita', 'it'],
  es: ['spa', 'es'],
  pt: ['por', 'pt'],
  nl: ['dut', 'nld', 'nl'],
  pl: ['pol', 'pl'],
  sv: ['swe', 'sv'],
  da: ['dan', 'da'],
  fi: ['fin', 'fi'],
  cs: ['cze', 'ces', 'cs'],
  ro: ['rum', 'ron', 'ro'],
  el: ['gre', 'ell', 'el'],
  hu: ['hun', 'hu'],
};

const CONTAINERS: Record<string, string[]> = {
  mkv: ['matroska'],
  webm: ['webm'],
  mp4: ['mp4', 'mov'],
};

function containerSupported(format: string, containers: string[]): boolean {
  const names = format.split(',');
  return containers.some((container) =>
    (CONTAINERS[container] ?? [container]).some((name) => names.includes(name)),
  );
}

function videoSupported(
  video: NonNullable<ProbedMedia['video']>,
  supported: string[],
): boolean {
  if (video.codec === 'hevc' && video.bitDepth > 8) {
    return supported.includes('hevc10');
  }
  // Browsers decode 8-bit H.264 only
  if (video.codec === 'h264' && video.bitDepth > 8) return false;
  return supported.includes(video.codec);
}

/** The audio track of the user's language, else the default one, else the first */
export function pickAudioTrack(
  audio: ProbedMedia['audio'],
  language?: string,
): number {
  const tags = language ? (LANGUAGE_TAGS[language] ?? [language]) : [];
  const inLanguage = audio.findIndex(
    (track) => !!track.language && tags.includes(track.language.toLowerCase()),
  );
  if (inLanguage >= 0) return inLanguage;
  const byDefault = audio.findIndex((track) => track.isDefault);
  return byDefault >= 0 ? byDefault : 0;
}

/**
 * How a file is played on a client: as it is when the client plays its
 * container, its video and the audio track to play, which has to be the one
 * the file plays by default; else in HLS, which every client plays (hls.js,
 * or natively on Tizen and Safari), with the audio converted, and the video
 * too when the client does not decode it.
 */
export function planPlayback(
  media: ProbedMedia,
  capabilities: ClientCapabilities,
  language?: string,
): PlaybackPlan {
  const audioTrack = pickAudioTrack(media.audio, language);
  const audio = media.audio[audioTrack];
  const defaultTrack = pickAudioTrack(media.audio);

  if (media.video && !videoSupported(media.video, capabilities.video)) {
    return {
      method: 'transcode',
      audioTrack,
      reason: `video ${media.video.codec} ${media.video.bitDepth}-bit`,
    };
  }
  if (audio && !capabilities.audio.includes(audio.codec)) {
    return { method: 'remux', audioTrack, reason: `audio ${audio.codec}` };
  }
  if (!containerSupported(media.format, capabilities.containers)) {
    return { method: 'remux', audioTrack, reason: `container ${media.format}` };
  }
  if (audioTrack !== defaultTrack) {
    return { method: 'remux', audioTrack, reason: 'audio in the language' };
  }
  return { method: 'direct', audioTrack };
}

export const SEGMENT_SECONDS = 6;

/** The VOD playlist of an HLS session, with every segment, so that the player can seek anywhere */
export function buildPlaylist(duration: number): string {
  const count = Math.max(1, Math.ceil(duration / SEGMENT_SECONDS));
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-TARGETDURATION:${SEGMENT_SECONDS}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
  ];
  for (let index = 0; index < count; index++) {
    const length = Math.min(
      SEGMENT_SECONDS,
      duration - index * SEGMENT_SECONDS,
    );
    lines.push(`#EXTINF:${Math.max(length, 0.1).toFixed(3)},`, `${index}.ts`);
  }
  lines.push('#EXT-X-ENDLIST', '');
  return lines.join('\n');
}
