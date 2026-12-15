import { describe, expect, it } from 'vitest';
import { EpisodeMetadata, SeriesMetadata } from './metadata.entity.js';
import { TmdbSeriesFull } from './tmdb/tmdb.dto.js';

const series = SeriesMetadata.from({
  id: 100,
  name: 'Test Show',
  seasons: [
    {
      season_number: 1,
      episodes: [
        {
          season_number: 1,
          episode_number: 2,
          name: 'Second',
          overview: '',
          air_date: '2020-01-08',
          runtime: 42,
          still_path: '/still.jpg',
          vote_average: 7.5,
        },
      ],
    },
  ],
} as TmdbSeriesFull);

describe('EpisodeMetadata.find', () => {
  it('reads an episode off its season in the series document', () => {
    expect(EpisodeMetadata.find(series, 1, 2)).toMatchObject({
      seriesTmdbId: '100',
      seasonNumber: 1,
      episodeNumber: 2,
      name: 'Second',
      overview: undefined,
      airDate: '2020-01-08',
      runtime: 42,
      stillPath: '/still.jpg',
      voteAverage: 7.5,
    });
  });

  it('finds nothing for an episode or a season the series does not have', () => {
    expect(EpisodeMetadata.find(series, 1, 3)).toBeUndefined();
    expect(EpisodeMetadata.find(series, 2, 1)).toBeUndefined();
  });
});
