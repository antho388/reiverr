import { EntityManager } from '@mikro-orm/sqlite';
import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { MediaType, Pair } from '../common/common.dto.js';
import { Transaction, transactional } from '../common/transaction.utils.js';
import { IndexersService, Release } from '../indexers/indexers.service.js';
import { JobsService } from '../jobs/jobs.service.js';
import { UsersService } from '../users/users.service.js';
import { rankReleases } from './release-choice.js';
import { MetadataService } from '../metadata/metadata.service.js';
import { hasEpisode, hasSeason } from '../metadata/metadata.utils.js';
import { RequestSource } from './request-source.entity.js';
import { MediaRequest } from './request.entity.js';
import { RequestsService } from './requests.service.js';
import { writeSource } from './requests.utils.js';

/** What a user picks a source for: a season (episode 0) or an episode of a series, or a movie (season and episode 0) */
export interface SelectionTarget extends Pair {
  season: number;
  episode: number;
}

/**
 * Where the requests of a user get their files: the release or the file the
 * user selected for a movie, a season or an episode. Every change reconciles
 * the requests of the pair and has the fulfilment look at the requests in scope.
 */
/** A season with this many requests without a source is looked for as a season pack first */
const PACK_FIRST_FROM = 3;
/** The best ranked releases tried, as a link of one may lead nowhere */
const TRIES = 3;
/** When nothing was found, the indexers are searched again after this long */
const SEARCH_AGAIN_AFTER = 12 * 60 * 60 * 1000;

@Injectable()
export class RequestSourcesService implements OnModuleInit {
  private readonly logger = new Logger(RequestSourcesService.name);

  constructor(
    private readonly em: EntityManager,
    private readonly metadataService: MetadataService,
    private readonly indexersService: IndexersService,
    private readonly requestsService: RequestsService,
    private readonly usersService: UsersService,
    private readonly jobs: JobsService,
  ) {}

  onModuleInit() {
    this.jobs.define('requests.selectSources', {
      concurrency: 2,
      retry: true,
      run: (payload) => this.selectSources(payload),
    });
  }

  /**
   * Chooses releases for the requests of a user in a season, or for a movie,
   * that have no source, when the user leaves the choice to the server
   * (`ReleasePreferencesDto.mode` `auto`): the best ranked of the indexers'
   * releases by the user's quality and audio (`rankReleases`). Several
   * requests of a season are looked for as a season pack first, a few as
   * their episodes, each falling back to the other. What finds nothing is
   * searched again later, as releases come out after the episodes air.
   */
  async selectSources(target: Pair & { season: number }): Promise<void> {
    const { userId, mediaType, tmdbId, season } = target;
    const { preferences, language } =
      await this.usersService.getReleasePreferences(this.em, userId);
    if (preferences.mode !== 'auto') return;

    const missing = () =>
      this.requestsService
        .findRequestsWithSources(this.em, { userId, mediaType, tmdbId })
        .then((requests) =>
          requests.filter(
            (request) => request.season === season && !request.source,
          ),
        );
    const rank = (releases: Release[]) =>
      rankReleases(releases, preferences, language);

    let left = await missing();
    if (!left.length) return;

    if (mediaType === MediaType.Movie) {
      await this.selectBest(
        rank(await this.indexersService.searchMovieReleases(tmdbId)),
        { userId, mediaType, tmdbId, season: 0, episode: 0 },
      );
    } else {
      const pack = async () =>
        this.selectBest(
          rank(await this.indexersService.searchSeriesReleases(tmdbId, season)),
          { userId, mediaType, tmdbId, season, episode: 0 },
        );
      const episodes = async () => {
        for (const { episode } of await missing()) {
          await this.selectBest(
            rank(
              await this.indexersService.searchSeriesReleases(
                tmdbId,
                season,
                episode,
              ),
            ),
            { userId, mediaType, tmdbId, season, episode },
          );
        }
      };

      if (left.length >= PACK_FIRST_FROM) {
        if (!(await pack())) await episodes();
      } else {
        await episodes();
        if ((await missing()).length) await pack();
      }
    }

    left = await missing();
    if (left.length) {
      this.logger.log(
        `No release found for ${left.length} request(s) of ${mediaType} ${tmdbId} season ${season}, searching again later`,
      );
      await this.jobs.enqueue(this.em, 'requests.selectSources', target, {
        runAt: new Date(Date.now() + SEARCH_AGAIN_AFTER),
      });
    }
  }

  /** Selects the first of the ranked releases whose link leads somewhere */
  private async selectBest(
    ranked: Release[],
    target: SelectionTarget,
  ): Promise<boolean> {
    for (const release of ranked.slice(0, TRIES)) {
      try {
        await this.selectRelease(target, release.id);
        this.logger.log(`Chose ${release.title} for ${JSON.stringify(target)}`);
        return true;
      } catch (error) {
        this.logger.warn(
          `Could not use ${release.title}: ${(error as Error).message}`,
        );
      }
    }
    return false;
  }

  /**
   * Makes a release the torrent that the requests of a user for an episode,
   * with episode 0 for a season, or for a movie get their files from. The
   * release is resolved now, so that a link that leads nowhere fails here,
   * and kept with its magnet link or .torrent file so that it can be
   * downloaded long after the search result has expired. Download ahead
   * requests the episodes that have a source, so the requests are
   * reconciled, and the fulfilment looks at the requests in scope.
   */
  async selectRelease(
    target: SelectionTarget,
    releaseId: string,
  ): Promise<void> {
    await this.assertTarget(target);

    const release = this.indexersService.getRelease(releaseId);
    if (!release) {
      throw new NotFoundException('Release not found, search again');
    }
    // Fetches the .torrent file, outside any transaction
    const torrent = await this.indexersService.resolveTorrent(release);

    await transactional(this.em, async (tx) => {
      await writeSource(tx, {
        ...target,
        kind: 'torrent',
        infoHash: torrent.infoHash,
        title: release.title,
        indexer: release.indexer,
        size: release.size,
        magnetUrl: release.magnetUrl ?? torrent.magnetUrl,
        torrentFile: torrent.torrentFile,
      });
      await this.sourceChanged(tx, target);
    });
  }

  /**
   * Makes a file in the library what the requests of a user for an episode
   * or a movie have. Whether the file is of the episode and in the library
   * is the fulfilment's to tell, when it looks at the request.
   */
  async selectFile(
    target: SelectionTarget,
    mediaFileId: string,
  ): Promise<void> {
    await this.assertTarget(target);

    await transactional(this.em, async (tx) => {
      await writeSource(tx, { ...target, kind: 'file', mediaFileId });
      await this.sourceChanged(tx, target);
    });
  }

  /**
   * Forgets the torrent a user selected for a season, or the torrent or the
   * file for an episode or a movie. An episode falls back to its season's
   * torrent.
   */
  async clearSelection(target: SelectionTarget): Promise<boolean> {
    const { userId, mediaType, tmdbId, season, episode } = target;

    return transactional(this.em, async (tx) => {
      const deleted = await tx.nativeDelete(RequestSource, {
        userId,
        mediaType,
        tmdbId,
        season,
        episode,
      });
      if (!deleted) return false;

      await this.sourceChanged(tx, target);

      return true;
    });
  }

  /** The movie, or the season or episode of the series, has to exist */
  private async assertTarget(target: SelectionTarget): Promise<void> {
    const { mediaType, tmdbId, season, episode } = target;
    if (mediaType === MediaType.Movie) {
      const movie = await this.metadataService.getMovieByTmdbId(tmdbId);
      if (!movie) throw new NotFoundException('Movie not found');
      return;
    }

    const series = await this.metadataService.getSeriesByTmdbId(tmdbId);
    if (!series) throw new NotFoundException('Series not found');

    const exists =
      episode === 0
        ? hasSeason(series.tmdbSeries, season)
        : hasEpisode(series.tmdbSeries, season, episode);
    if (!exists) throw new NotFoundException('Season or episode not found');
  }

  /** Reconciles the requests of the pair, and has the fulfilment look at the requests of the user in the scope of a source: the movie's, the season's or the episode's */
  private async sourceChanged(tx: Transaction, target: SelectionTarget) {
    const { userId, mediaType, tmdbId, season, episode } = target;
    await this.requestsService.reconcileRequests(tx, target);
    const requests = await tx.find(
      MediaRequest,
      {
        userId,
        tmdbId,
        mediaType,
        season,
        ...(episode !== 0 && { episode }),
      },
      { fields: ['id'] },
    );
    await this.requestsService.reconcileBindingsLater(
      tx,
      requests.map((request) => request.id),
    );
  }
}
