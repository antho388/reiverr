import { ApiProperty } from '@nestjs/swagger';

export class VpnSettingsDto {
  @ApiProperty({
    description:
      'Whether the torrents connect to peers through a VPN Gate server. While the tunnel is down, they connect to nothing.',
  })
  enabled: boolean;

  @ApiProperty({
    type: 'string',
    nullable: true,
    description:
      'The country of the servers to use, as an ISO 3166-1 alpha-2 code such as JP; null is any country',
  })
  country: string | null;
}

export enum VpnState {
  Off = 'off',
  Connecting = 'connecting',
  Connected = 'connected',
  Failed = 'failed',
}

export class VpnServerDto {
  @ApiProperty()
  hostName: string;

  @ApiProperty()
  ip: string;

  @ApiProperty()
  country: string;

  @ApiProperty({ description: 'ISO 3166-1 alpha-2, as JP' })
  countryCode: string;

  @ApiProperty({ description: "VPN Gate's ranking, higher is better" })
  score: number;

  @ApiProperty({ description: 'Milliseconds' })
  ping: number;

  @ApiProperty({ description: 'Bits per second' })
  speed: number;

  @ApiProperty()
  sessions: number;

  @ApiProperty({
    description:
      'The server failed to connect or dropped the tunnel lately, and is skipped for a while',
  })
  failed: boolean;
}

export class VpnStatusDto {
  @ApiProperty({ enum: VpnState })
  state: VpnState;

  @ApiProperty({
    required: false,
    description:
      'Why this server cannot run the VPN, as a missing capability of its container',
  })
  unavailable?: string;

  @ApiProperty({
    description:
      'Whether the torrents are kept from any route but the tunnel. While the VPN is enabled and this is false, no torrent starts.',
  })
  killSwitch: boolean;

  @ApiProperty({ type: VpnServerDto, required: false })
  server?: VpnServerDto;

  @ApiProperty({ type: 'string', format: 'date-time', required: false })
  connectedAt?: string;

  @ApiProperty({ required: false, description: 'Why the last attempt failed' })
  error?: string;
}
