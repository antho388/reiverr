import { ReleasePreferencesDto } from '../users/user.entity.js';

export type ReleasePreferences = ReleasePreferencesDto;
export type QualityPreference = ReleasePreferences['quality'];
export type AudioPreference = ReleasePreferences['audio'];

export interface ReleaseCandidate {
  title: string;
  seeders: number;
}

const RESOLUTIONS = [2160, 1080, 720, 480] as const;
type Resolution = (typeof RESOLUTIONS)[number];

// Words of release titles, after the title is cut into lowercase words
const RESOLUTION_WORDS: Record<Resolution, string[]> = {
  2160: ['2160p', '4k', 'uhd'],
  1080: ['1080p', '1080i'],
  720: ['720p'],
  480: ['480p', '576p', 'sd', 'dvdrip', 'xvid'],
};

/** Copies of the cinema screen or of a preview: never chosen */
const BANNED_WORDS = [
  'cam',
  'camrip',
  'hdcam',
  'ts',
  'telesync',
  'hdts',
  'tc',
  'telecine',
  'screener',
  'scr',
  'dvdscr',
  'workprint',
  'sample',
];

const MULTI_WORDS = ['multi', 'dual', 'dualaudio'];

/** The words that say a release has the audio of a language, by ISO 639-1 code */
const LANGUAGE_WORDS: Record<string, string[]> = {
  fr: ['french', 'truefrench', 'vff', 'vfq', 'vfi', 'vf', 'vf2', 'fr', 'fre'],
  en: ['english', 'eng'],
  de: ['german', 'deutsch', 'ger', 'de'],
  it: ['italian', 'ita'],
  es: ['spanish', 'esp', 'spa', 'castellano', 'latino'],
  pt: ['portuguese', 'por', 'dublado', 'ptbr'],
  nl: ['dutch', 'nl', 'vlaams', 'flemish'],
  pl: ['polish', 'pl', 'lektor', 'plsub'],
  sv: ['swedish', 'swe'],
  da: ['danish', 'dan'],
  fi: ['finnish', 'fin'],
  cs: ['czech', 'cz', 'cze'],
  ro: ['romanian', 'rom', 'ro'],
  el: ['greek', 'gre', 'ell'],
  hu: ['hungarian', 'hun'],
};

const words = (title: string): Set<string> =>
  new Set(
    title
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  );

function resolutionOf(titleWords: Set<string>): Resolution | undefined {
  return RESOLUTIONS.find((resolution) =>
    RESOLUTION_WORDS[resolution].some((word) => titleWords.has(word)),
  );
}

/** How well a resolution fits the wanted one: the wanted one first, then the one below, then above */
function resolutionScore(
  resolution: Resolution | undefined,
  wanted: QualityPreference,
): number {
  if (resolution === undefined) return 30;
  const wantedResolution = Number.parseInt(wanted, 10);
  if (resolution === wantedResolution) return 100;
  if (resolution < wantedResolution) {
    return resolution ===
      RESOLUTIONS[RESOLUTIONS.indexOf(wantedResolution as Resolution) + 1]
      ? 60
      : 10;
  }
  return 40;
}

/**
 * How well the audio fits: the preferred kind first, the other kind next,
 * and a release that names no language last, as it is usually in the
 * original language, which is what a user of English wants.
 */
function audioScore(
  titleWords: Set<string>,
  language: string,
  audio: AudioPreference,
): number {
  const isMulti = MULTI_WORDS.some((word) => titleWords.has(word));
  const languageWords = LANGUAGE_WORDS[language] ?? [];
  const hasLanguage = languageWords.some((word) => titleWords.has(word));
  const namesALanguage = Object.values(LANGUAGE_WORDS).some((list) =>
    list.some((word) => titleWords.has(word)),
  );

  if (audio === 'multi') {
    if (isMulti) return 80;
    if (hasLanguage) return 60;
  } else {
    if (hasLanguage && !isMulti) return 80;
    if (isMulti) return 60;
  }
  if (!namesALanguage) return language === 'en' ? 70 : 20;
  return 0;
}

/**
 * The score of a release for a user, or undefined for a release that is not
 * to be chosen: one that nobody seeds, or a copy of the cinema screen. The
 * resolution counts most, then the audio, then how well it is seeded, then
 * a codec that old TVs play without transcoding.
 */
export function scoreRelease(
  release: ReleaseCandidate,
  preferences: Pick<ReleasePreferences, 'quality' | 'audio'>,
  language: string,
): number | undefined {
  const titleWords = words(release.title);
  if (release.seeders < 1) return undefined;
  if (BANNED_WORDS.some((word) => titleWords.has(word))) return undefined;

  const codec =
    titleWords.has('x264') || titleWords.has('h264') || titleWords.has('avc')
      ? 10
      : 0;
  const tenBit = titleWords.has('10bit') ? -5 : 0;
  const seeding = Math.min(50, 15 * Math.log10(1 + release.seeders));

  return (
    resolutionScore(resolutionOf(titleWords), preferences.quality) +
    audioScore(titleWords, language, preferences.audio) +
    seeding +
    codec +
    tenBit
  );
}

/** The releases worth choosing for a user, best first */
export function rankReleases<T extends ReleaseCandidate>(
  releases: T[],
  preferences: Pick<ReleasePreferences, 'quality' | 'audio'>,
  language: string,
): T[] {
  return releases
    .map((release) => ({
      release,
      score: scoreRelease(release, preferences, language),
    }))
    .filter(
      (ranked): ranked is { release: T; score: number } =>
        ranked.score !== undefined,
    )
    .sort((a, b) => b.score - a.score)
    .map(({ release }) => release);
}
