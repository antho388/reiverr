// The entry of the torrent engine process, forked by ProcessTorrentEngine.
// It runs the webtorrent engine and reports the state of every torrent.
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
