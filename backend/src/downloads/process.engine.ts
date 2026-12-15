import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { ChildProcess, fork } from 'node:child_process';
import { lchown, mkdir, readdir } from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOWNLOADS_DIR, TORRENT_UID } from '../consts.js';
import {
  TorrentEngine,
  TorrentHandle,
  TorrentState,
} from './torrent-engine.js';
import type {
  EngineCommand,
  EngineReport,
} from './torrent-process.messages.js';
import { VpnService } from './vpn/vpn.service.js';

const ENTRY = fileURLToPath(
  new URL('./torrent-engine.process.js', import.meta.url),
);
const SHUTDOWN_TIMEOUT = 10_000;

class ProcessTorrentHandle implements TorrentHandle {
  private state: TorrentState;
  private progress: Record<number, number> = {};
  private readonly listeners: (() => void)[] = [];

  constructor(
    private readonly engine: ProcessTorrentEngine,
    private readonly id: number,
    private readonly directory: string,
  ) {
    this.state = {
      ready: false,
      wanted: [],
      complete: [],
      hasData: false,
      stats: {
        peers: 0,
        downloadSpeed: 0,
        uploadSpeed: 0,
        downloaded: 0,
        uploaded: 0,
      },
    };
  }

  getState(): TorrentState {
    return this.state;
  }

  setWantedFiles(indexes: number[]): void {
    this.state = { ...this.state, wanted: [...indexes] };
    this.engine.send({ type: 'setWantedFiles', id: this.id, indexes });
  }

  getFileProgress(index: number): number {
    if (!this.state.ready) return 0;
    if (this.state.complete.includes(index)) return 1;
    return this.progress[index] ?? 0;
  }

  getFilePath(index: number): string {
    const file = this.state.files?.[index];
    if (!file) throw new Error(`The torrent has no file ${index}`);
    return path.join(this.directory, file.path);
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  destroy(): Promise<void> {
    return this.engine.destroy(this.id);
  }

  receive(report: Extract<EngineReport, { type: 'state' }>): void {
    // The wanted files are the server's: a report may predate the last change
    this.state = { ...report.state, wanted: this.state.wanted };
    this.progress = report.progress;
    if (report.changed) this.notify();
  }

  fail(message: string): void {
    if (this.state.error) return;
    this.state = { ...this.state, error: message };
    this.notify();
  }

  private notify() {
    this.listeners.forEach((listener) => listener());
  }
}

/**
 * The webtorrent engine in a process of its own, so that its traffic can be
 * told from the server's: run as root, the server runs it as `TORRENT_UID`,
 * which the VPN routes by. The process starts with the first torrent, and
 * again after it stops; the torrents of a process that stopped fail, as
 * those of a client that stops do. It does not start while the VPN is
 * enabled and cannot keep the torrents to the tunnel.
 */
@Injectable()
export class ProcessTorrentEngine
  implements TorrentEngine, OnApplicationShutdown
{
  private readonly logger = new Logger(ProcessTorrentEngine.name);
  private child?: Promise<ChildProcess>;
  private current?: ChildProcess;
  private readonly handles = new Map<number, ProcessTorrentHandle>();
  private readonly destroying = new Map<number, () => void>();
  private nextId = 1;

  constructor(private readonly vpnService: VpnService) {
    // A running process follows the VPN being enabled or disabled
    vpnService.onTorrentDnsChange((servers) =>
      this.current?.send({
        type: 'setDnsServers',
        servers,
      } satisfies EngineCommand),
    );
  }

  add(source: string | Buffer, directory: string): TorrentHandle {
    // The client would fetch any other string as a URL or read it as a path
    if (typeof source === 'string' && !source.startsWith('magnet:')) {
      throw new Error('The source is not a magnet link');
    }

    const id = this.nextId++;
    const handle = new ProcessTorrentHandle(this, id, directory);
    this.handles.set(id, handle);
    this.send({
      type: 'add',
      id,
      source: typeof source === 'string' ? source : new Uint8Array(source),
      directory,
    });
    return handle;
  }

  /** Commands go out in the order they are sent, once the process runs */
  send(
    command: Exclude<EngineCommand, { type: 'shutdown' | 'setDnsServers' }>,
  ): void {
    this.getChild()
      .then((child) => child.send(command))
      .catch((error: Error) =>
        this.handles.get(command.id)?.fail(error.message),
      );
  }

  destroy(id: number): Promise<void> {
    if (!this.handles.delete(id) || !this.child) return Promise.resolve();

    return new Promise((resolve) => {
      this.destroying.set(id, resolve);
      this.send({ type: 'destroy', id });
    });
  }

  async onApplicationShutdown(): Promise<void> {
    const running = this.child;
    this.child = undefined;
    this.current = undefined;
    const child = await running?.catch(() => undefined);
    if (!child || child.exitCode !== null) return;

    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => child.kill('SIGKILL'), SHUTDOWN_TIMEOUT);
      child.once('exit', () => {
        clearTimeout(timeout);
        resolve();
      });
      child.send({ type: 'shutdown' } satisfies EngineCommand);
    });
  }

  private getChild(): Promise<ChildProcess> {
    if (!this.child) {
      this.child = this.startChild();
      // A process that did not start leaves the next command to try again
      this.child.catch(() => (this.child = undefined));
    }
    return this.child;
  }

  private async startChild(): Promise<ChildProcess> {
    this.vpnService.assertTorrentNetwork();

    const asRoot = process.getuid?.() === 0;
    if (asRoot) await giveDownloadsTo(TORRENT_UID);

    const child = fork(ENTRY, [], {
      serialization: 'advanced',
      ...(asRoot ? { uid: TORRENT_UID, gid: TORRENT_UID } : {}),
    });
    this.current = child;
    child.send({
      type: 'setDnsServers',
      servers: this.vpnService.getTorrentDnsServers(),
    } satisfies EngineCommand);

    child.on('message', (report: EngineReport) => {
      if (report.type === 'state') {
        this.handles.get(report.id)?.receive(report);
      } else {
        this.destroying.get(report.id)?.();
        this.destroying.delete(report.id);
      }
    });
    child.once('exit', (code, signal) => {
      const reason = `The torrent engine process stopped (${signal ?? `code ${code}`})`;
      // The process the server stops at its shutdown is no longer current
      if (this.current === child) {
        this.current = undefined;
        this.child = undefined;
        this.logger.error(reason);
      }

      this.handles.forEach((handle) => handle.fail(reason));
      this.handles.clear();
      this.destroying.forEach((resolve) => resolve());
      this.destroying.clear();
    });

    return child;
  }
}

/** The engine process writes the downloads as its own user */
async function giveDownloadsTo(uid: number): Promise<void> {
  await mkdir(DOWNLOADS_DIR, { recursive: true });

  const walk = async (directory: string): Promise<void> => {
    await lchown(directory, uid, uid);
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(entryPath);
      else await lchown(entryPath, uid, uid);
    }
  };
  await walk(DOWNLOADS_DIR);
}
