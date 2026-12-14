import { ChildProcess, spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { VPN_DEVICE } from './vpn-routing.js';

const CONNECT_TIMEOUT = 30_000;
const CONNECTED = 'Initialization Sequence Completed';
const LAST_LINES = 20;

// Directives of a downloaded configuration that would run commands, ask for
// credentials or route the whole server: the tunnel only carries the traffic
// that the routing rules send to it
const DROPPED_DIRECTIVES = [
  'dev',
  'dev-type',
  'dev-node',
  'up',
  'down',
  'route-up',
  'route-pre-down',
  'ipchange',
  'script-security',
  'auth-user-pass',
  'redirect-gateway',
  'route',
  'route-ipv6',
  'management',
  'log',
  'log-append',
  'daemon',
  'user',
  'group',
  'plugin',
];

/** Removes the directives that the tunnel does not take from a downloaded configuration */
export function sanitizeOpenVpnConfig(config: string): string {
  return config
    .split(/\r?\n/)
    .filter((line) => {
      const directive = line.trim().split(/\s+/)[0]?.toLowerCase();
      return !DROPPED_DIRECTIVES.includes(directive);
    })
    .join('\n');
}

/**
 * One OpenVPN process, run as root on the tunnel device and adding no routes
 * of its own. `connect` resolves once the tunnel is up and rejects when the
 * process ends or does not get there in time; `onClose` is called when a
 * tunnel that was up goes down without `close`.
 */
export class OpenVpnTunnel {
  private process?: ChildProcess;
  private readonly lastLines: string[] = [];
  private closing = false;
  private closeListener?: (reason: string) => void;

  constructor(private readonly directory: string) {}

  async connect(config: string): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const configPath = path.join(this.directory, 'server.ovpn');
    await writeFile(configPath, sanitizeOpenVpnConfig(config), { mode: 0o600 });

    // prettier-ignore
    const child = spawn('openvpn', [
      '--config', configPath,
      '--dev', VPN_DEVICE,
      '--dev-type', 'tun',
      '--route-nopull',
      '--script-security', '1',
      '--auth-nocache',
      '--connect-retry-max', '1',
      '--resolv-retry', '0',
      '--ping', '10',
      '--ping-exit', '60',
      // VPN Gate's servers offer older ciphers and certificates than OpenVPN 2.6 and OpenSSL 3 accept by default
      '--data-ciphers', 'AES-256-GCM:AES-128-GCM:CHACHA20-POLY1305:AES-128-CBC',
      '--data-ciphers-fallback', 'AES-128-CBC',
      '--tls-cipher', 'DEFAULT:@SECLEVEL=0',
      '--verb', '3',
    ]);
    this.process = child;

    await new Promise<void>((resolve, reject) => {
      let connected = false;
      const timeout = setTimeout(() => {
        reject(new Error('The server did not answer in time'));
        child.kill('SIGTERM');
      }, CONNECT_TIMEOUT);

      const onOutput = (chunk: Buffer) => {
        for (const line of chunk.toString().split('\n')) {
          if (!line.trim()) continue;
          this.lastLines.push(line.trim());
          if (this.lastLines.length > LAST_LINES) this.lastLines.shift();
          if (!connected && line.includes(CONNECTED)) {
            connected = true;
            clearTimeout(timeout);
            resolve();
          }
        }
      };
      child.stdout.on('data', onOutput);
      child.stderr.on('data', onOutput);

      child.once('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.once('exit', (code) => {
        clearTimeout(timeout);
        const reason = this.describeExit(code);
        if (!connected) reject(new Error(reason));
        else if (!this.closing) this.closeListener?.(reason);
        void rm(configPath, { force: true });
      });
    });
  }

  onClose(listener: (reason: string) => void): void {
    this.closeListener = listener;
  }

  async close(): Promise<void> {
    const child = this.process;
    this.closing = true;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;

    await new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
      child.kill('SIGTERM');
    });
  }

  private describeExit(code: number | null): string {
    const error = [...this.lastLines]
      .reverse()
      .find((line) => /error|fatal|fail|exiting/i.test(line));
    return error ?? `OpenVPN stopped (code ${code})`;
  }
}
