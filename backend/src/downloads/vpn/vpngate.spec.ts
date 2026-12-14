import { describe, expect, it } from 'vitest';
import { sanitizeOpenVpnConfig } from './openvpn-tunnel.js';
import { parseVpnGateList } from './vpngate.js';

const config = ['client', 'dev tun', 'proto tcp', 'remote 1.2.3.4 443'].join(
  '\r\n',
);
const encoded = Buffer.from(config).toString('base64');
const header =
  '#HostName,IP,Score,Ping,Speed,CountryLong,CountryShort,NumVpnSessions,Uptime,TotalUsers,TotalTraffic,LogType,Operator,Message,OpenVPN_ConfigData_Base64';

describe('parseVpnGateList', () => {
  it('reads the servers with their configuration', () => {
    const csv = [
      '*vpn_servers',
      header,
      `public-vpn-1,1.2.3.4,120000,12,95000000,Japan,JP,40,1000,500,9000,2weeks,Daiyuu,,${encoded}`,
      '*',
    ].join('\r\n');

    expect(parseVpnGateList(csv)).toEqual([
      {
        hostName: 'public-vpn-1',
        ip: '1.2.3.4',
        score: 120000,
        ping: 12,
        speed: 95000000,
        country: 'Japan',
        countryCode: 'JP',
        sessions: 40,
        config,
      },
    ]);
  });

  it('keeps a row whose message holds commas', () => {
    const csv = [
      header,
      `vpn2,5.6.7.8,1,1,1,Korea Republic of,KR,1,1,1,1,2weeks,Op,"Hi, welcome, friend",${encoded}`,
    ].join('\n');

    expect(parseVpnGateList(csv).map((server) => server.countryCode)).toEqual([
      'KR',
    ]);
  });

  it('leaves out a row without a configuration', () => {
    const csv = [header, 'vpn3,9.9.9.9,1,1,1,Japan,JP,1,1,1,1,x,y,z,'].join(
      '\n',
    );

    expect(parseVpnGateList(csv)).toEqual([]);
  });

  it('fails on a list without the header', () => {
    expect(() => parseVpnGateList('<html>blocked</html>')).toThrow();
  });
});

describe('sanitizeOpenVpnConfig', () => {
  it('drops the directives that run commands or route the server', () => {
    const sanitized = sanitizeOpenVpnConfig(
      [
        'client',
        'dev tun',
        'remote 1.2.3.4 443',
        'up /bin/sh',
        'redirect-gateway def1',
        'auth-user-pass',
        '<ca>',
        'CERT',
        '</ca>',
      ].join('\n'),
    );

    expect(sanitized.split('\n')).toEqual([
      'client',
      'remote 1.2.3.4 443',
      '<ca>',
      'CERT',
      '</ca>',
    ]);
  });
});
