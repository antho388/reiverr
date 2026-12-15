import type { TorrentState } from './torrent-engine.js';

/** What the server tells the torrent engine process */
export type EngineCommand =
  | {
      type: 'add';
      id: number;
      /** A magnet link, or the contents of a .torrent file */
      source: string | Uint8Array;
      directory: string;
    }
  | { type: 'setWantedFiles'; id: number; indexes: number[] }
  | { type: 'destroy'; id: number }
  /** The DNS servers to resolve names with, reached through the VPN; null is the system's resolver */
  | { type: 'setDnsServers'; servers: string[] | null }
  | { type: 'shutdown' };

/** What the torrent engine process tells the server */
export type EngineReport =
  | {
      type: 'state';
      id: number;
      state: TorrentState;
      /** The progress of the wanted files, by index */
      progress: Record<number, number>;
      /** Whether the torrent became ready, failed or completed a wanted file since the last report */
      changed: boolean;
    }
  | { type: 'destroyed'; id: number };
