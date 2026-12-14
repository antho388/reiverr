import {
  BadRequestException,
  Injectable,
  Logger,
  OnApplicationShutdown,
} from '@nestjs/common';
import * as path from 'node:path';
import { TORRENT_UID } from '../../consts.js';
import { SettingsService } from '../../settings/settings.service.js';
import { OpenVpnTunnel } from './openvpn-tunnel.js';
import {
  findVpnUnavailability,
  installKillSwitch,
  removeKillSwitch,
  routeThroughTunnel,
} from './vpn-routing.js';
import {
  VpnServerDto,
  VpnSettingsDto,
  VpnState,
  VpnStatusDto,
} from './vpn.dto.js';
import { fetchVpnGateServers, VpnGateServer } from './vpngate.js';

export const VPN_SETTINGS_KEY = 'vpn';
export const DEFAULT_VPN_SETTINGS: VpnSettingsDto = {
  enabled: false,
  country: null,
};

const TUNNEL_DIRECTORY = path.resolve('config', 'vpn');
const SERVER_LIST_TTL = 30 * 60 * 1000;
const FAILED_SERVER_TTL = 30 * 60 * 1000;
/** Servers tried in one go before waiting */
const ATTEMPTS = 8;
const RETRY_DELAY = 5 * 60 * 1000;
const RECONNECT_DELAY = 5 * 1000;

/**
 * The tunnel of the torrents: the torrent engine runs in a process of its
 * own user (`TORRENT_UID`), and the routing rules send that user's traffic
 * to the tunnel of a VPN Gate server or nowhere. The rest of the server,
 * TMDB, the indexers and the clients, stays on the server's own route.
 *
 * Changes are made one at a time, and a connection that a later change made
 * stale gives up at its next step (`generation`).
 */
@Injectable()
export class VpnService implements OnApplicationShutdown {
  private readonly logger = new Logger(VpnService.name);
  private unavailable?: string;
  private enabled = false;
  private country: string | null = null;
  private killSwitch = false;
  private state = VpnState.Off;
  private server?: VpnGateServer;
  private connectedAt?: Date;
  private error?: string;
  private tunnel?: OpenVpnTunnel;
  /** The tunnel being connected, closed by a change that makes it stale */
  private pendingTunnel?: OpenVpnTunnel;
  private generation = 0;
  private retryTimer?: NodeJS.Timeout;
  private serverList?: { fetchedAt: number; servers: VpnGateServer[] };
  /** When each server, by IP, last failed */
  private readonly failedServers = new Map<string, number>();
  private changes: Promise<unknown> = Promise.resolve();

  constructor(private readonly settingsService: SettingsService) {}

  /** At boot, before any torrent starts */
  async start(): Promise<void> {
    this.unavailable = await findVpnUnavailability();
    const { enabled, country } = await this.getSettings();
    this.country = country;
    if (enabled) await this.change(() => this.enable());
  }

  /**
   * Fails while the VPN is enabled and the torrents are not kept from the
   * server's own route, so that the torrent engine does not start then.
   */
  assertTorrentNetwork(): void {
    if (this.enabled && !this.killSwitch) {
      throw new Error(
        `The VPN is enabled but cannot protect the torrents: ${this.unavailable ?? this.error ?? 'the routing is not in place'}`,
      );
    }
  }

  getSettings(): Promise<VpnSettingsDto> {
    return this.settingsService.getOrCreateValue(
      VPN_SETTINGS_KEY,
      DEFAULT_VPN_SETTINGS,
    );
  }

  async updateSettings(settings: VpnSettingsDto): Promise<VpnSettingsDto> {
    const { enabled, country } = settings ?? {};
    if (typeof enabled !== 'boolean') {
      throw new BadRequestException('enabled must be a boolean');
    }
    if (country !== null && !/^[A-Z]{2}$/.test(country ?? '')) {
      throw new BadRequestException(
        'country must be null or a two letter country code, as JP',
      );
    }
    if (enabled && this.unavailable) {
      throw new BadRequestException(this.unavailable);
    }

    const previous = await this.getSettings();
    const saved = await this.settingsService.saveValue<VpnSettingsDto>(
      VPN_SETTINGS_KEY,
      { enabled, country },
    );

    if (
      enabled !== previous.enabled ||
      (enabled && country !== previous.country)
    ) {
      await this.change(async () => {
        await this.disable();
        this.country = country;
        if (enabled) await this.enable();
      });
    }
    this.country = country;
    return saved;
  }

  /** Leaves the current server for the next one */
  async reconnect(): Promise<void> {
    if (!this.enabled) {
      throw new BadRequestException('The VPN is not enabled');
    }
    await this.change(async () => {
      if (this.server) this.failedServers.set(this.server.ip, Date.now());
      // Makes the attempt in progress stale before its tunnel is closed under it
      this.generation++;
      await this.closeTunnel();
      this.connectLater(0);
    });
  }

  getStatus(): VpnStatusDto {
    return {
      state: this.state,
      unavailable: this.unavailable,
      killSwitch: this.killSwitch,
      server: this.server && this.toServerDto(this.server),
      connectedAt: this.connectedAt?.toISOString(),
      error: this.error,
    };
  }

  async listServers(): Promise<VpnServerDto[]> {
    const servers = await this.getServers();
    return servers.map((server) => this.toServerDto(server));
  }

  async onApplicationShutdown(): Promise<void> {
    this.generation++;
    clearTimeout(this.retryTimer);
    await this.closeTunnel();
  }

  private change<T>(work: () => Promise<T>): Promise<T> {
    const next = this.changes.then(work);
    this.changes = next.catch(() => undefined);
    return next;
  }

  private async enable(): Promise<void> {
    this.enabled = true;
    if (this.unavailable) {
      this.fail(this.unavailable);
      return;
    }

    try {
      await installKillSwitch(TORRENT_UID);
      this.killSwitch = true;
    } catch (error) {
      this.fail((error as Error).message);
      return;
    }
    this.connectLater(0);
  }

  private async disable(): Promise<void> {
    this.enabled = false;
    this.generation++;
    clearTimeout(this.retryTimer);
    await this.closeTunnel();
    if (this.killSwitch) {
      await removeKillSwitch();
      this.killSwitch = false;
    }
    this.state = VpnState.Off;
    this.server = undefined;
    this.error = undefined;
  }

  private connectLater(delay: number): void {
    clearTimeout(this.retryTimer);
    const generation = ++this.generation;
    // Not one of the changes: trying servers takes minutes, and a change
    // that comes meanwhile makes the attempt stale instead of waiting for it
    this.retryTimer = setTimeout(() => {
      this.connect(generation).catch((error: Error) =>
        this.logger.error(`VPN: ${error.message}`),
      );
    }, delay);
  }

  private async connect(generation: number): Promise<void> {
    if (generation !== this.generation) return;
    this.state = VpnState.Connecting;
    this.connectedAt = undefined;

    let candidates: VpnGateServer[];
    try {
      candidates = this.pickServers(await this.getServers(), this.country);
    } catch (error) {
      this.fail((error as Error).message);
      this.connectLater(RETRY_DELAY);
      return;
    }

    for (const server of candidates) {
      if (generation !== this.generation) return;
      this.server = server;

      const tunnel = new OpenVpnTunnel(TUNNEL_DIRECTORY);
      this.pendingTunnel = tunnel;
      try {
        await tunnel.connect(server.config);
        await routeThroughTunnel();
      } catch (error) {
        await tunnel.close();
        if (generation !== this.generation) return;
        this.failedServers.set(server.ip, Date.now());
        this.error = `${server.hostName}: ${(error as Error).message}`;
        this.logger.warn(`VPN: ${this.error}`);
        continue;
      }

      if (generation !== this.generation) {
        await tunnel.close();
        return;
      }
      this.pendingTunnel = undefined;
      this.tunnel = tunnel;
      this.state = VpnState.Connected;
      this.connectedAt = new Date();
      this.error = undefined;
      this.logger.log(
        `VPN: connected to ${server.hostName} (${server.country})`,
      );

      tunnel.onClose((reason) => {
        if (this.tunnel !== tunnel) return;
        this.tunnel = undefined;
        this.failedServers.set(server.ip, Date.now());
        this.error = `${server.hostName}: ${reason}`;
        this.logger.warn(`VPN: the tunnel went down, ${this.error}`);
        this.state = VpnState.Connecting;
        this.connectLater(RECONNECT_DELAY);
      });
      return;
    }

    this.fail(
      candidates.length
        ? `No VPN Gate server could be reached. Last: ${this.error}`
        : 'VPN Gate lists no server for this country right now',
    );
    this.connectLater(RETRY_DELAY);
  }

  private pickServers(
    servers: VpnGateServer[],
    country: string | null,
  ): VpnGateServer[] {
    const now = Date.now();
    return servers
      .filter((server) => !country || server.countryCode === country)
      .filter(
        (server) =>
          now - (this.failedServers.get(server.ip) ?? 0) > FAILED_SERVER_TTL,
      )
      .sort((a, b) => b.score - a.score)
      .slice(0, ATTEMPTS);
  }

  private async getServers(): Promise<VpnGateServer[]> {
    const { serverList } = this;
    if (serverList && Date.now() - serverList.fetchedAt < SERVER_LIST_TTL) {
      return serverList.servers;
    }

    const servers = await fetchVpnGateServers();
    this.serverList = { fetchedAt: Date.now(), servers };
    return servers;
  }

  private async closeTunnel(): Promise<void> {
    const { tunnel, pendingTunnel } = this;
    this.tunnel = undefined;
    this.pendingTunnel = undefined;
    this.connectedAt = undefined;
    await Promise.all([tunnel?.close(), pendingTunnel?.close()]);
  }

  private fail(error: string): void {
    this.state = VpnState.Failed;
    this.error = error;
    this.logger.error(`VPN: ${error}`);
  }

  private toServerDto(server: VpnGateServer): VpnServerDto {
    const failedAt = this.failedServers.get(server.ip);
    return {
      hostName: server.hostName,
      ip: server.ip,
      country: server.country,
      countryCode: server.countryCode,
      score: server.score,
      ping: server.ping,
      speed: server.speed,
      sessions: server.sessions,
      failed:
        failedAt !== undefined && Date.now() - failedAt <= FAILED_SERVER_TTL,
    };
  }
}
