/** The public server list of VPN Gate (vpngate.net), the OpenVPN configurations included */
export const VPNGATE_API_URL = 'https://www.vpngate.net/api/iphone/';

const FETCH_TIMEOUT = 20_000;

/** A volunteer server of VPN Gate that takes OpenVPN connections */
export interface VpnGateServer {
  hostName: string;
  ip: string;
  /** VPN Gate's ranking, higher is better */
  score: number;
  /** Milliseconds, from VPN Gate's own measurement */
  ping: number;
  /** Bits per second */
  speed: number;
  country: string;
  /** ISO 3166-1 alpha-2, as `JP` */
  countryCode: string;
  sessions: number;
  /** The OpenVPN configuration, as a .ovpn file */
  config: string;
}

const COLUMNS = [
  'HostName',
  'IP',
  'Score',
  'Ping',
  'Speed',
  'CountryLong',
  'CountryShort',
  'NumVpnSessions',
] as const;

/**
 * Reads the CSV of the API: a `*vpn_servers` line, the header after a `#`,
 * one row per server with the configuration in base64 as its last column,
 * and a `*` line. A row without a configuration is left out.
 */
export function parseVpnGateList(csv: string): VpnGateServer[] {
  const lines = csv.split(/\r?\n/).filter((line) => line.trim() !== '');
  const headerLine = lines.find((line) => line.startsWith('#'));
  if (!headerLine) throw new Error('The VPN Gate list has no header');

  const header = headerLine.slice(1).split(',');
  const indexes = COLUMNS.map((column) => header.indexOf(column));
  if (indexes.some((index) => index < 0)) {
    throw new Error('The VPN Gate list does not have the expected columns');
  }
  const [hostName, ip, score, ping, speed, country, countryCode, sessions] =
    indexes;

  return lines.flatMap((line): VpnGateServer[] => {
    if (line.startsWith('#') || line.startsWith('*')) return [];

    const fields = line.split(',');
    // The message column before the configuration may hold commas
    const config = Buffer.from(fields.at(-1) ?? '', 'base64').toString('utf8');
    if (fields.length < header.length || !config.includes('remote ')) {
      return [];
    }

    return [
      {
        hostName: fields[hostName],
        ip: fields[ip],
        score: Number(fields[score]) || 0,
        ping: Number(fields[ping]) || 0,
        speed: Number(fields[speed]) || 0,
        country: fields[country],
        countryCode: fields[countryCode],
        sessions: Number(fields[sessions]) || 0,
        config,
      },
    ];
  });
}

export async function fetchVpnGateServers(): Promise<VpnGateServer[]> {
  const response = await fetch(VPNGATE_API_URL, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT),
  }).catch((error: Error) => {
    throw new Error(`VPN Gate cannot be reached: ${error.message}`);
  });
  if (!response.ok) {
    throw new Error(`VPN Gate answered ${response.status}`);
  }

  const servers = parseVpnGateList(await response.text());
  if (!servers.length) throw new Error('VPN Gate listed no server');
  return servers;
}
