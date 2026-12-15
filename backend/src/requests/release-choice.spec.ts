import { describe, expect, it } from 'vitest';
import { rankReleases, scoreRelease } from './release-choice.js';

const french = { quality: '1080p', audio: 'language' } as const;

describe('scoreRelease', () => {
  it('leaves out releases nobody seeds and copies of the cinema screen', () => {
    expect(
      scoreRelease(
        { title: 'Show.S01E01.1080p.WEB.x264', seeders: 0 },
        french,
        'fr',
      ),
    ).toBeUndefined();
    expect(
      scoreRelease(
        { title: 'Movie.2024.HDCAM.x264', seeders: 500 },
        french,
        'fr',
      ),
    ).toBeUndefined();
    expect(
      scoreRelease({ title: 'Movie.2024.TS.x264', seeders: 500 }, french, 'fr'),
    ).toBeUndefined();
  });
});

describe('rankReleases', () => {
  const titles = [
    'Show.S01E01.2160p.WEB.H265-GRP',
    'Show.S01E01.MULTi.1080p.WEB.x264-GRP',
    'Show.S01E01.FRENCH.1080p.WEB.x264-GRP',
    'Show.S01E01.720p.HDTV.x264-GRP',
    'Show.S01E01.1080p.WEB.x264-GRP',
  ];
  const releases = titles.map((title) => ({ title, seeders: 20 }));
  const ranked = (
    preferences: Parameters<typeof rankReleases>[1],
    language: string,
  ) =>
    rankReleases(releases, preferences, language).map(
      (release) => release.title,
    );

  it('puts the language of the user first by default, then MULTI', () => {
    expect(ranked(french, 'fr').slice(0, 2)).toEqual([
      'Show.S01E01.FRENCH.1080p.WEB.x264-GRP',
      'Show.S01E01.MULTi.1080p.WEB.x264-GRP',
    ]);
  });

  it('puts MULTI first when the user prefers it', () => {
    expect(ranked({ quality: '1080p', audio: 'multi' }, 'fr')[0]).toBe(
      'Show.S01E01.MULTi.1080p.WEB.x264-GRP',
    );
  });

  it('takes a release that names no language for a user of English', () => {
    expect(ranked({ quality: '1080p', audio: 'language' }, 'en')[0]).toBe(
      'Show.S01E01.1080p.WEB.x264-GRP',
    );
  });

  it('follows the wanted resolution', () => {
    expect(ranked({ quality: '2160p', audio: 'language' }, 'en')[0]).toBe(
      'Show.S01E01.2160p.WEB.H265-GRP',
    );
  });

  it('prefers a better seeded release among equals', () => {
    expect(
      rankReleases(
        [
          { title: 'Movie.2024.1080p.WEB.x264-A', seeders: 3 },
          { title: 'Movie.2024.1080p.WEB.x264-B', seeders: 300 },
        ],
        french,
        'en',
      )[0].title,
    ).toBe('Movie.2024.1080p.WEB.x264-B');
  });
});
