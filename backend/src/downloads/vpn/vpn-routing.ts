import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/** The routing table that holds the tunnel's default route */
export const VPN_TABLE = 7000;
export const VPN_DEVICE = 'tun-reiverr';

// Rules apply in the order of their priorities, lowest first
const PRIORITY_LOCAL = 6999;
const PRIORITY_TUNNEL = 7000;
const PRIORITY_KILL_SWITCH = 7001;

/**
 * The policy routing that sends the traffic of one user, the torrent engine
 * process, through the tunnel and nowhere else:
 * - the routes of the main table that are not the default route (the local
 *   network, the DNS server of a container network), so that names resolve,
 * - else the default route of the tunnel's table,
 * - else nothing: the kill switch, for while the tunnel is down.
 * IPv6 goes nowhere, as the tunnel carries IPv4 only.
 */
export async function installKillSwitch(uid: number): Promise<void> {
  await removeKillSwitch();

  const users = `${uid}-${uid}`;
  // prettier-ignore
  await ip(['-4', 'rule', 'add', 'priority', `${PRIORITY_LOCAL}`, 'uidrange', users, 'lookup', 'main', 'suppress_prefixlength', '0']);
  // prettier-ignore
  await ip(['-4', 'rule', 'add', 'priority', `${PRIORITY_TUNNEL}`, 'uidrange', users, 'lookup', `${VPN_TABLE}`]);
  // prettier-ignore
  await ip(['-4', 'rule', 'add', 'priority', `${PRIORITY_KILL_SWITCH}`, 'uidrange', users, 'prohibit']);
  // A server without IPv6 has no IPv6 route to keep the torrents from
  // prettier-ignore
  await ip(['-6', 'rule', 'add', 'priority', `${PRIORITY_KILL_SWITCH}`, 'uidrange', users, 'prohibit'])
    .catch(async (error: Error) => {
      if (await succeeds(['rule', 'list'], '-6')) throw error;
    });
}

/** Lets the torrent engine process use the default route of the server again */
export async function removeKillSwitch(): Promise<void> {
  for (const family of ['-4', '-6']) {
    for (const priority of [
      PRIORITY_LOCAL,
      PRIORITY_TUNNEL,
      PRIORITY_KILL_SWITCH,
    ]) {
      // A priority can hold several rules; deleting fails once it holds none
      while (
        await succeeds(['rule', 'del', 'priority', `${priority}`], family)
      );
    }
  }
}

/** Points the tunnel's table at the tunnel, once it is up */
export async function routeThroughTunnel(): Promise<void> {
  // prettier-ignore
  await ip(['-4', 'route', 'replace', 'default', 'dev', VPN_DEVICE, 'table', `${VPN_TABLE}`]);
}

/**
 * Why the server cannot route the torrent engine through a tunnel, if it
 * cannot: it has to run as root, with the `ip` of iproute2 and OpenVPN, and
 * the container needs the NET_ADMIN capability and /dev/net/tun.
 */
export async function findVpnUnavailability(): Promise<string | undefined> {
  if (process.platform !== 'linux') return 'The VPN needs Linux';
  if (process.getuid?.() !== 0) {
    return 'The VPN needs the server to run as root';
  }
  if (!(await succeeds(['rule', 'list'], '-4'))) {
    return 'The ip command of iproute2 is missing';
  }
  const openvpn = await exec('openvpn', ['--version']).catch(
    (error: NodeJS.ErrnoException & { stdout?: string }) =>
      // OpenVPN prints its version and exits with 1
      error.code === 'ENOENT' ? undefined : { stdout: error.stdout ?? '' },
  );
  if (!openvpn?.stdout.includes('OpenVPN')) return 'OpenVPN is not installed';
  if (!existsSync('/dev/net/tun')) {
    return 'The tunnel device is missing: the container needs /dev/net/tun';
  }

  const probe = PRIORITY_KILL_SWITCH + 1;
  // prettier-ignore
  if (!(await succeeds(['rule', 'add', 'priority', `${probe}`, 'uidrange', '1-1', 'prohibit'], '-4'))) {
    return 'The server may not change the routing: the container needs the NET_ADMIN capability';
  }
  await succeeds(['rule', 'del', 'priority', `${probe}`], '-4');

  return undefined;
}

async function ip(args: string[]): Promise<void> {
  await exec('ip', args).catch((error: Error & { stderr?: string }) => {
    throw new Error(
      `ip ${args.join(' ')}: ${error.stderr?.trim() || error.message}`,
    );
  });
}

async function succeeds(args: string[], family: string): Promise<boolean> {
  return exec('ip', [family, ...args]).then(
    () => true,
    () => false,
  );
}
