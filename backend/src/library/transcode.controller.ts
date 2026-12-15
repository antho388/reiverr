import { Controller, Delete, Get, Param, Res } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { TranscodeService } from './transcode.service.js';

/**
 * The HLS of a playback session. Players fetch the playlist and the
 * segments without headers or the token, so the routes take no user: the
 * session id, made for an authenticated user and impossible to guess, is
 * what gives access.
 */
@ApiTags('library')
@Controller('library/transcode')
export class TranscodeController {
  constructor(private readonly transcodeService: TranscodeService) {}

  @Get(':sessionId/index.m3u8')
  @ApiOkResponse({ description: 'The VOD playlist of the session' })
  getPlaylist(@Param('sessionId') sessionId: string, @Res() res: Response) {
    res
      .type('application/vnd.apple.mpegurl')
      .send(this.transcodeService.getPlaylist(sessionId));
  }

  @Get(':sessionId/:segment.ts')
  @ApiOkResponse({ description: 'A segment, written on demand' })
  async getSegment(
    @Param('sessionId') sessionId: string,
    @Param('segment') segment: string,
    @Res() res: Response,
  ) {
    const segmentPath = await this.transcodeService.getSegment(
      sessionId,
      Number(segment),
    );
    res.type('video/mp2t').sendFile(segmentPath);
  }

  @Delete(':sessionId')
  async stopSession(@Param('sessionId') sessionId: string): Promise<void> {
    await this.transcodeService.stop(sessionId);
  }
}
