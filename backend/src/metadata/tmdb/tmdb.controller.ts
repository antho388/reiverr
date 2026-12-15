import { Cache, CACHE_MANAGER } from '@nestjs/cache-manager';
import {
  All,
  Controller,
  Inject,
  Logger,
  Param,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { GetAuthUser, UserAccessControl } from '../../auth/auth.guard.js';
import { TMDB_API_KEY, TMDB_CACHE_TTL } from '../../consts.js';
import { User } from '../../users/user.entity.js';
import { MetadataService } from '../metadata.service.js';
import axios, { AxiosError } from 'axios';

@UseGuards(UserAccessControl)
@Controller('tmdb')
export class TmdbController {
  private logger = new Logger(TmdbController.name);
  constructor(
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private metadataService: MetadataService,
  ) {}

  // @UseInterceptors(CacheInterceptor)
  // @CacheTTL(METADATA_CACHE_TTL)
  // The frontend has its own clients for the proxy, so it is not an operation of the API
  @ApiExcludeEndpoint()
  @All('v3/proxy/*path')
  async tmdbProxy(
    @Param() params: any,
    @Req() req: Request,
    @Res() res: Response,
    @GetAuthUser() user: User,
  ) {
    const query = req.url.split('?')[1];
    const path = params.path.join('/');
    const uri = query ? `${path}?${query}` : path;
    const cached = await this.cacheManager.get(uri).catch((e) => {
      this.logger.error('Error getting cache', e);
      return null;
    });

    if (cached && req.method === 'GET') {
      res.json(cached);
      return cached;
    }

    // The cached documents are TMDB's default language, English: a request in
    // another language goes to TMDB, so that titles and overviews are translated
    const language = new URLSearchParams(query ?? '').get('language');
    const inCachedLanguage = !language || language.startsWith('en');
    const seriesId = path.match(/^3\/tv\/(\d+)$/)?.[1];
    const movieId = path.match(/^3\/movie\/(\d+)$/)?.[1];
    if (req.method === 'GET' && inCachedLanguage && (seriesId || movieId)) {
      const document = seriesId
        ? (await this.metadataService.getSeriesByTmdbId(seriesId))?.tmdbSeries
        : (await this.metadataService.getMovieByTmdbId(movieId!))?.tmdbMovie;
      if (!document) {
        res.status(404).json({
          status_code: 34,
          status_message: 'The resource you requested could not be found.',
        });
        return;
      }
      res.json(document);
      return document;
    }

    this.logger.debug(`TMDB proxy cache miss: ${req.method} ${uri}`);

    const proxyRes = await axios(`https://api.themoviedb.org/${uri}`, {
      method: req.method || 'GET',
      headers: {
        Authorization: `Bearer ${TMDB_API_KEY}`,
      },
      data: req.method === 'GET' ? undefined : req.body,
    }).catch((e: AxiosError) => {
      this.logger.error(`TMDB Proxy error: ${e.status}, ${e.message}`);
      return e.response;
    });

    // TMDB's own answer and status reach the client, a 404 as a 404
    if (!proxyRes) {
      res.status(502).json({ status_message: 'TMDB cannot be reached' });
      return;
    }
    const json = proxyRes.data;
    res.status(proxyRes.status);
    res.json(json);
    if (req.method === 'GET' && proxyRes.status < 400)
      await this.cacheManager.set(uri, json, TMDB_CACHE_TTL);
  }
}
