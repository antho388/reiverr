// The entry of the torrent engine process, forked by ProcessTorrentEngine.
// It runs the webtorrent engine and reports the state of every torrent.
import dns from 'node:dns';
import net from 'node:net';
import { TorrentHandle } from './torrent-engine.js';
import type {
  EngineCommand,
  EngineReport,
} from './torrent-process.messages.js';
import { WebTorrentEngine } from './webtorrent.engine.js';

const REPORT_INTERVAL = 1000;

interface Entry {
  handle: TorrentHandle;
  changed: boolean;
}

const engine = new WebTorrentEngine();
const systemLookup = dns.lookup;

/**
 * Has every name the engine looks up (trackers, DHT bootstrap nodes, web
 * seeds) resolved by the given servers, which this process reaches through
 * the VPN like the rest of its traffic, instead of by the server's resolver,
 * which would leak the names outside the tunnel. IPv4 only, as the tunnel.
 */
function setDnsServers(servers: string[] | null): void {
  if (!servers) {
    dns.lookup = systemLookup;
    return;
  }

  const resolver = new dns.Resolver({ timeout: 5000, tries: 2 });
  resolver.setServers(servers);
  dns.lookup = ((
    hostname: string,
    options: unknown,
    callback?: (...args: unknown[]) => void,
  ) => {
    const done = (typeof options === 'function' ? options : callback) as (
      ...args: unknown[]
    ) => void;
    const all =
      typeof options === 'object' &&
      options !== null &&
      'all' in options &&
      options.all;
    if (net.isIP(hostname) || hostname === 'localhost') {
      return systemLookup(
        hostname,
        options as dns.LookupOptions,
        done as never,
      );
    }
    resolver.resolve4(hostname, (error, addresses) => {
      if (error) return done(error);
      if (all)
        return done(
          null,
          addresses.map((address) => ({ address, family: 4 })),
        );
      done(null, addresses[0], 4);
    });
  }) as typeof dns.lookup;
}
const entries = new Map<number, Entry>();

function send(report: EngineReport): void {
  process.send?.(report);
}

function report(id: number): void {
  const entry = entries.get(id);
  if (!entry) return;

  const state = entry.handle.getState();
  const progress: Record<number, number> = {};
  if (state.ready) {
    for (const index of state.wanted) {
      progress[index] = entry.handle.getFileProgress(index);
    }
  }
  send({ type: 'state', id, state, progress, changed: entry.changed });
  entry.changed = false;
}

process.on('message', (command: EngineCommand) => {
  // A command that throws would throw into its caller in the server's process:
  // it fails that call and leaves the other torrents running
  try {
    run(command);
  } catch (error) {
    console.error(`The torrent engine refused ${command.type}:`, error);
  }
});

function run(command: EngineCommand): void {
  switch (command.type) {
    case 'add': {
      const source =
        typeof command.source === 'string'
          ? command.source
          : Buffer.from(command.source);
      const handle = engine.add(source, command.directory);
      const entry: Entry = { handle, changed: false };
      entries.set(command.id, entry);
      handle.onChange(() => {
        entry.changed = true;
        report(command.id);
      });
      report(command.id);
      break;
    }
    case 'setWantedFiles':
      entries.get(command.id)?.handle.setWantedFiles(command.indexes);
      report(command.id);
      break;
    case 'destroy': {
      const entry = entries.get(command.id);
      entries.delete(command.id);
      void (entry?.handle.destroy() ?? Promise.resolve()).then(() =>
        send({ type: 'destroyed', id: command.id }),
      );
      break;
    }
    case 'setDnsServers':
      setDnsServers(command.servers);
      break;
    case 'shutdown':
      void engine.onApplicationShutdown().then(() => process.exit(0));
      break;
  }
}

// The server is gone: nothing would read the torrents any more
process.on('disconnect', () => {
  void engine.onApplicationShutdown().then(() => process.exit(0));
});

setInterval(() => {
  for (const id of entries.keys()) report(id);
}, REPORT_INTERVAL);
