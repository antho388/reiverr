import { Entity, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';
import { ApiProperty, ApiSchema } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { TMDB_CACHE_TTL } from '../consts.js';
import { TmdbMovieFull, TmdbSeriesFull } from './tmdb/tmdb.dto.js';
import { SeasonEpisodeDto } from './tmdb/tmdb.v3.generated.dto.js';

@Entity()
@ApiSchema({ name: 'MovieMetadataDto' })
export class MovieMetadata {
  @ApiProperty({ required: false, type: 'string' })
  @PrimaryKey({ type: 'uuid' })
  id: string = randomUUID();

  @ApiProperty({ required: true, type: 'string' })
  @Property({ unique: true })
  tmdbId: string;

  //

  @ApiProperty({ required: false, type: TmdbMovieFull })
  @Property({ type: 'json' })
  tmdbMovie: TmdbMovieFull;

  @ApiProperty({ required: false, type: 'string' })
  @Property({ nullable: true })
  name?: string;

  @ApiProperty({ required: false, type: 'string' })
  @Property({ nullable: true })
  releaseDate?: Date;

  @ApiProperty({ required: false, type: 'string' })
  @Property({ nullable: true })
  posterPath?: string;

  @ApiProperty({ required: false, type: 'number' })
  @Property({ nullable: true })
  runtime?: number;

  //

  @ApiProperty({ type: 'string' })
  @Property()
  updatedAt: Date;

  private constructor() {}

  static from(tmdbMovie: TmdbMovieFull) {
    return new MovieMetadata().updateFrom(tmdbMovie);
  }

  updateFrom(tmdbMovie: TmdbMovieFull): MovieMetadata {
    this.tmdbId = String(tmdbMovie.id);
    this.tmdbMovie = tmdbMovie;
    this.updatedAt = new Date();
    this.name = tmdbMovie.title;
    this.releaseDate = tmdbMovie.release_date
      ? new Date(tmdbMovie.release_date)
      : undefined;
    this.posterPath = tmdbMovie.poster_path ?? undefined;
    this.runtime = tmdbMovie.runtime ?? undefined;
    return this;
  }

  needsUpdate() {
    const releaseDate = this.tmdbMovie?.release_date;

    if (!this.tmdbMovie) return true;
    if (!this.updatedAt) return true;
    if (
      releaseDate &&
      new Date() > new Date(releaseDate) &&
      new Date(this.updatedAt) < new Date(releaseDate)
    )
      return true;

    // Is stale

    if (new Date().getTime() - this.updatedAt.getTime() > TMDB_CACHE_TTL)
      return true;

    return false;
  }
}

@Entity()
@ApiSchema({ name: 'SeriesMetadataDto' })
export class SeriesMetadata {
  @ApiProperty({ required: false, type: 'string' })
  @PrimaryKey({ type: 'uuid' })
  id: string = randomUUID();

  @ApiProperty({ required: true, type: 'string' })
  @Property({ unique: true })
  tmdbId: string;

  //

  @ApiProperty({ required: false, type: TmdbSeriesFull })
  @Property({ type: 'json' })
  tmdbSeries: TmdbSeriesFull;

  @ApiProperty({ required: false, type: 'string' })
  @Property({ nullable: true })
  name?: string;

  @ApiProperty({ required: false, type: 'string' })
  @Property({ nullable: true })
  firstReleaseDate?: Date;

  @ApiProperty({ required: false, type: 'string' })
  @Property({ nullable: true })
  lastReleaseDate?: Date;

  @ApiProperty({ required: false, type: 'string' })
  @Property({ nullable: true })
  nextReleaseDate?: Date;

  @ApiProperty({ required: false, type: 'number' })
  @Property({ nullable: true })
  lastSeasonNumber?: number;

  @ApiProperty({ required: false, type: 'number' })
  @Property({ nullable: true })
  lastEpisodeNumber?: number;

  @ApiProperty({ required: false, type: 'string' })
  @Property({ nullable: true })
  posterPath?: string;

  //

  @ApiProperty({ type: 'string' })
  @Property()
  updatedAt: Date;

  private constructor() {}

  static from(tmdbSeries: TmdbSeriesFull) {
    return new SeriesMetadata().updateFrom(tmdbSeries);
  }

  updateFrom(tmdbSeries: TmdbSeriesFull): SeriesMetadata {
    this.tmdbId = String(tmdbSeries.id);
    this.tmdbSeries = tmdbSeries;
    this.updatedAt = new Date();
    this.firstReleaseDate = tmdbSeries.first_air_date
      ? new Date(tmdbSeries.first_air_date)
      : undefined;
    this.lastReleaseDate = tmdbSeries.last_air_date
      ? new Date(tmdbSeries.last_air_date)
      : undefined;
    this.nextReleaseDate = tmdbSeries.next_episode_to_air?.air_date
      ? new Date(tmdbSeries.next_episode_to_air.air_date)
      : undefined;
    this.lastEpisodeNumber = tmdbSeries.last_episode_to_air?.episode_number;
    this.lastSeasonNumber = tmdbSeries.last_episode_to_air?.season_number;
    this.name = tmdbSeries.name;
    this.posterPath = tmdbSeries.poster_path ?? undefined;
    return this;
  }

  needsUpdate() {
    const nextAirDate = this.tmdbSeries?.next_episode_to_air?.air_date;

    // Is missing an episode

    if (!this.tmdbSeries) return true;
    if (!this.updatedAt) return true;
    if (
      nextAirDate &&
      new Date() > new Date(nextAirDate) &&
      new Date(this.updatedAt) < new Date(nextAirDate)
    )
      return true;

    // Is stale

    if (new Date().getTime() - this.updatedAt.getTime() > TMDB_CACHE_TTL)
      return true;

    return false;
  }
}

/**
 * An episode of a series, read off the season it is in, in the cached
 * document of the series: no request to TMDB of its own
 */
export class EpisodeMetadata {
  @ApiProperty({ description: 'The TMDB id of the series' })
  seriesTmdbId: string;

  @ApiProperty()
  seasonNumber: number;

  @ApiProperty()
  episodeNumber: number;

  @ApiProperty({ required: false })
  name?: string;

  @ApiProperty({ required: false })
  overview?: string;

  @ApiProperty({ required: false, description: 'As TMDB gives it, YYYY-MM-DD' })
  airDate?: string;

  @ApiProperty({ required: false, description: 'Minutes' })
  runtime?: number;

  @ApiProperty({ required: false })
  stillPath?: string;

  @ApiProperty({ required: false })
  voteAverage?: number;

  @ApiProperty({ type: SeasonEpisodeDto })
  tmdbEpisode: SeasonEpisodeDto;

  /** The episode of a series document, or undefined when it has none of that number */
  static find(
    series: SeriesMetadata,
    seasonNumber: number,
    episodeNumber: number,
  ): EpisodeMetadata | undefined {
    const tmdbEpisode = series.tmdbSeries?.seasons
      ?.find((season) => season.season_number === seasonNumber)
      ?.episodes?.find((episode) => episode.episode_number === episodeNumber);
    if (!tmdbEpisode) return undefined;

    return {
      seriesTmdbId: series.tmdbId,
      seasonNumber,
      episodeNumber,
      name: tmdbEpisode.name,
      overview: tmdbEpisode.overview || undefined,
      airDate: tmdbEpisode.air_date,
      runtime: tmdbEpisode.runtime,
      stillPath: tmdbEpisode.still_path ?? undefined,
      voteAverage: tmdbEpisode.vote_average,
      tmdbEpisode,
    };
  }
}
