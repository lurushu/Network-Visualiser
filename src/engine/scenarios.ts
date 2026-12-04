import { traceroute, ttlLoop } from './icmp'
import { ripUpdates } from './rip'
import { numbered } from './seqnum'
import { dnsLookup, TTL } from './dns'
import { verifyCert } from './tlscert'
import type { NetLink, NetNode, TlsCert, TlsConfig } from './types'
import { arrivalAt as arrivalOf, lastHop as lastHopOf } from './timing'
import type { PacketSpec, Scenario } from './types'

const mk = (
  id: string,
  path: string[],
  start: number,
  src: [string, string],
  dst: [string, string],
  l4: [number, number, string],
  proto: string,
  payload: string,
): PacketSpec => ({
  id,
  path,
  start,
  hopTicks: 2,
  headers: {
    l2: { srcMac: src[1], dstMac: dst[1], etherType: '0x0800 (IPv4)' },
    l3: { srcIp: src[0], dstIp: dst[0], protocol: proto, ttl: 64 },
    l4: { srcPort: l4[0], dstPort: l4[1], flags: l4[2] },
    payload,
  },
})

const A: [string, string] = ['10.0.0.11', 'aa:00:00:00:00:11']
const B: [string, string] = ['10.0.0.12', 'aa:00:00:00:00:12']
const S: [string, string] = ['93.184.216.34', 'bb:00:00:00:00:99']

export const placeholderScenario: Scenario = {
  id: 'placeholder',
  nameKey: 'scenario.placeholder.name',
  descKey: 'scenario.placeholder.desc',
  nodes: [
    { id: 'pc1', label: 'PC-1', kind: 'host', x: 120, y: 120, ip: A[0] },
    { id: 'pc2', label: 'PC-2', kind: 'host', x: 120, y: 340, ip: B[0] },
    { id: 'sw', label: 'Switch', kind: 'switch', x: 340, y: 230 },
    {
      id: 'rt', label: 'Router', kind: 'router', x: 560, y: 230,
      routes: [
        { prefix: '10.0.0.0/24', via: 'sw' },
        { prefix: '93.184.216.0/24', via: 'srv' },
        { prefix: '0.0.0.0/0', via: 'srv' },
      ],
    },
    { id: 'srv', label: 'Web', kind: 'server', x: 780, y: 230, ip: S[0] },
  ],
  links: [
    { id: 'l1', a: 'pc1', b: 'sw' },
    { id: 'l2', a: 'pc2', b: 'sw' },
    { id: 'l3', a: 'sw', b: 'rt' },
    { id: 'l4', a: 'rt', b: 'srv' },
  ],
  packets: [
    mk('p1', ['pc1', 'sw', 'rt', 'srv'], 0, A, S, [49152, 80, 'SYN'], 'TCP', 'TCP handshake: SYN'),
    mk('p2', ['srv', 'rt', 'sw', 'pc1'], 7, S, A, [80, 49152, 'SYN, ACK'], 'TCP', 'TCP handshake: SYN-ACK'),
    mk('p3', ['pc1', 'sw', 'rt', 'srv'], 14, A, S, [49152, 80, 'ACK'], 'TCP', 'TCP handshake: ACK'),
    mk('p4', ['pc2', 'sw', 'pc1'], 4, B, A, [5353, 5353, '-'], 'UDP', 'Hello from PC-2 (24 B)'),
  ],
}

const lan = placeholderScenario.nodes
const lanLinks = placeholderScenario.links

export const arpScenario: Scenario = {
  id: 'arp',
  nameKey: 'scenario.arp.name',
  descKey: 'scenario.arp.desc',
  nodes: lan,
  links: lanLinks,
  packets: [
    // broadcast request: flooded by the switch to every port
    ...['pc2', 'rt'].map((dst, i) => ({
      ...mk(`arp-req-${i}`, ['pc1', 'sw', dst], 0, A, ['10.0.0.12', 'ff:ff:ff:ff:ff:ff'], [0, 0, '-'], 'ARP', 'Who has 10.0.0.12? Tell 10.0.0.11'),
      headers: {
        l2: { srcMac: A[1], dstMac: 'ff:ff:ff:ff:ff:ff', etherType: '0x0806 (ARP)' },
        l3: { srcIp: A[0], dstIp: '10.0.0.12', protocol: 'ARP', ttl: 0 },
        l4: { srcPort: 0, dstPort: 0, flags: 'request' },
        payload: 'Who has 10.0.0.12? Tell 10.0.0.11',
      },
    })),
    {
      ...mk('arp-rep', ['pc2', 'sw', 'pc1'], 5, B, A, [0, 0, '-'], 'ARP', ''),
      headers: {
        l2: { srcMac: B[1], dstMac: A[1], etherType: '0x0806 (ARP)' },
        l3: { srcIp: B[0], dstIp: A[0], protocol: 'ARP', ttl: 0 },
        l4: { srcPort: 0, dstPort: 0, flags: 'reply' },
        payload: '10.0.0.12 is at aa:00:00:00:00:12',
      },
    },
  ],
}

/** DHCP: a host with no address broadcasts for one; the router (10.0.0.1) is the DHCP server. */
const R: [string, string] = ['10.0.0.1', 'aa:00:00:00:00:01']
const BCAST = 'ff:ff:ff:ff:ff:ff'
const dhcp = (id: string, path: string[], start: number, from: 'client' | 'server', flags: string, payload: string, yiaddr = false): PacketSpec => {
  const fromClient = from === 'client'
  // before it has a lease the client is 0.0.0.0 and everything it sends is a broadcast
  return {
    id,
    path,
    start,
    hopTicks: 2,
    headers: {
      l2: { srcMac: fromClient ? A[1] : R[1], dstMac: fromClient ? BCAST : A[1], etherType: '0x0800 (IPv4)' },
      l3: {
        srcIp: fromClient ? '0.0.0.0' : R[0],
        dstIp: fromClient ? '255.255.255.255' : yiaddr ? A[0] : '255.255.255.255',
        protocol: 'UDP',
        ttl: 64,
      },
      l4: { srcPort: fromClient ? 68 : 67, dstPort: fromClient ? 67 : 68, flags },
      payload,
    },
  }
}

export const dhcpScenario: Scenario = {
  id: 'dhcp',
  nameKey: 'scenario.dhcp.name',
  descKey: 'scenario.dhcp.desc',
  nodes: lan.map((n) => (n.id === 'rt' ? { ...n, ip: R[0] } : n)),
  links: lanLinks,
  packets: [
    // 1 Discover and 3 Request are broadcasts: the switch floods them to every other port
    ...['pc2', 'rt'].map((dst, i) => dhcp(`dhcp-discover-${i}`, ['pc1', 'sw', dst], 0, 'client', 'DISCOVER', 'DHCPDISCOVER: any DHCP server out there? (client has no IP yet)')),
    dhcp('dhcp-offer', ['rt', 'sw', 'pc1'], 5, 'server', 'OFFER', 'DHCPOFFER: yiaddr=10.0.0.11, lease 3600 s, gateway 10.0.0.1', true),
    ...['pc2', 'rt'].map((dst, i) => dhcp(`dhcp-request-${i}`, ['pc1', 'sw', dst], 10, 'client', 'REQUEST', 'DHCPREQUEST: I accept 10.0.0.11 from server 10.0.0.1')),
    dhcp('dhcp-ack', ['rt', 'sw', 'pc1'], 15, 'server', 'ACK', 'DHCPACK: 10.0.0.11 is yours; lease 3600 s', true),
  ],
}

/** NAT/PAT: PC-1 and PC-2 both use source port 49200; the router rewrites them to one public IP with distinct ports. */
const PUB = '203.0.113.5'
const natPacket = (
  id: string, path: string[], start: number,
  src: [string, string, number], dst: [string, string, number], flags: string, payload: string,
  nat: PacketSpec['nat'], extra: Partial<PacketSpec> = {},
): PacketSpec => ({
  id, path, start, hopTicks: 2, ...(nat ? { nat } : {}), ...extra,
  headers: {
    l2: { srcMac: src[1], dstMac: dst[1], etherType: '0x0800 (IPv4)' },
    l3: { srcIp: src[0], dstIp: dst[0], protocol: 'TCP', ttl: 64 },
    l4: { srcPort: src[2], dstPort: dst[2], flags },
    payload,
  },
})
const natNodes = lan.map((n) => (n.id === 'rt' ? { ...n, ip: R[0], natIp: PUB } : n))
const P1 = `${A[0]}:49200`, P2 = `${B[0]}:49200`, O1 = `${PUB}:61001`, O2 = `${PUB}:61002`
const RT: [string, string] = [R[0], R[1]]

export const natScenario: Scenario = {
  id: 'nat',
  nameKey: 'scenario.nat.name',
  descKey: 'scenario.nat.desc',
  nodes: natNodes,
  links: lanLinks,
  packets: [
    // inside hosts send with private source addresses (same source port on purpose); not translated yet, so no nat tag
    natPacket('nat-1-in', ['pc1', 'sw', 'rt'], 0, [A[0], A[1], 49200], [S[0], R[1], 80], 'SYN', 'Private source 10.0.0.11:49200 arrives at the router', undefined),
    natPacket('nat-2-in', ['pc2', 'sw', 'rt'], 1, [B[0], B[1], 49200], [S[0], R[1], 80], 'SYN', 'Private source 10.0.0.12:49200: the same port as PC-1', undefined),
    // the router rewrites the source (these legs are what the NAT table records) to the public IP and picks a free port per inside host
    natPacket('nat-1-out', ['rt', 'srv'], 4, [PUB, RT[1], 61001], [S[0], S[1], 80], 'SYN', 'Translated: 10.0.0.11:49200 becomes 203.0.113.5:61001', { router: 'rt', dir: 'out', inside: P1, outside: O1 }),
    natPacket('nat-2-out', ['rt', 'srv'], 5, [PUB, RT[1], 61002], [S[0], S[1], 80], 'SYN', 'Translated: 10.0.0.12:49200 becomes 203.0.113.5:61002 (port differs)', { router: 'rt', dir: 'out', inside: P2, outside: O2 }),
    // replies address the public IP; the table maps the port back to the right host
    natPacket('nat-1-back', ['srv', 'rt'], 8, [S[0], S[1], 80], [PUB, RT[1], 61001], 'SYN, ACK', 'Reply to 203.0.113.5:61001', undefined),
    natPacket('nat-2-back', ['srv', 'rt'], 9, [S[0], S[1], 80], [PUB, RT[1], 61002], 'SYN, ACK', 'Reply to 203.0.113.5:61002', undefined),
    natPacket('nat-1-deliver', ['rt', 'sw', 'pc1'], 11, [S[0], RT[1], 80], [A[0], A[1], 49200], 'SYN, ACK', 'Translated back: 61001 becomes 10.0.0.11:49200', { router: 'rt', dir: 'in', inside: P1, outside: O1 }),
    natPacket('nat-2-deliver', ['rt', 'sw', 'pc2'], 12, [S[0], RT[1], 80], [B[0], B[1], 49200], 'SYN, ACK', 'Translated back: 61002 becomes 10.0.0.12:49200', { router: 'rt', dir: 'in', inside: P2, outside: O2 }),
    // nobody inside asked for port 61999: no table row, so the router drops it
    natPacket('nat-unsolicited', ['srv', 'rt'], 15, [S[0], S[1], 80], [PUB, RT[1], 61999], 'SYN', 'Unsolicited inbound: no NAT mapping for :61999, dropped at the router', undefined, { dropAtHop: 1 }),
  ],
}

/** TLS 1.3 over TCP: the TCP handshake, then one round trip of TLS, then encrypted application data. */
const FWD = ['pc1', 'sw', 'rt', 'srv'], BACK = [...FWD].reverse()
const TLS_CFG: TlsConfig = { client: 'pc1', server: 'srv', ca: 'ca', sni: 'example.com', today: '2026-12-04', trusted: ['Lab Root CA'] }
const GOOD_CERT: TlsCert = { subject: 'example.com', issuer: 'Lab Root CA', notAfter: '2027-06-30' }

/**
 * One TLS 1.3 session over TCP: TCP handshake, ClientHello, the server's hello + certificate, and then either the
 * client's Finished and encrypted data (certificate accepted) or a fatal alert and a RST (certificate refused).
 * The verdict is computed by verifyCert, not hard-coded.
 */
const tlsSession = (id: string, nameKey: string, o: { cert: TlsCert; attacker?: boolean }): Scenario => {
  const cfg: TlsConfig = { ...TLS_CFG, server: o.attacker ? 'mitm' : 'srv' }
  const end = o.attacker ? 'mitm' : 'srv'
  const fwd = ['pc1', 'sw', 'rt', end], back = [...fwd].reverse()
  const mkp = (name: string, f: boolean, start: number, flags: string, payload: string, tls?: PacketSpec['tls']): PacketSpec => ({
    ...mk(`${id}-${name}`, f ? fwd : back, start, f ? A : S, f ? S : A, f ? [49400, 443, flags] : [443, 49400, flags], 'TCP', payload),
    ...(tls ? { tls } : {}),
  })
  const alert = verifyCert(cfg, o.cert)
  const packets: PacketSpec[] = [
    mkp('syn', true, 0, 'SYN', 'TCP SYN to port 443'),
    mkp('synack', false, 6, 'SYN, ACK', 'TCP SYN-ACK'),
    mkp('ack', true, 12, 'ACK', 'TCP ACK: the TCP connection is up, TLS has not started yet'),
    mkp('clienthello', true, 18, 'PSH, ACK', 'TLS ClientHello: versions, cipher suites, key share (x25519), SNI example.com', { record: 'ClientHello', encrypted: false }),
    mkp('serverhello', false, 24, 'PSH, ACK', 'TLS ServerHello (key share) + EncryptedExtensions + Certificate + Finished: everything after ServerHello is already encrypted', { record: 'ServerHello', encrypted: false, cert: o.cert }),
  ]
  if (alert) {
    packets.push(
      mkp('alert', true, 30, 'PSH, ACK', `TLS Alert (fatal): ${alert.name} (${alert.code})`, { record: 'Alert', encrypted: false, alert }),
      mkp('rst', true, 36, 'RST, ACK', 'TCP RST: the client abandons the connection'),
    )
  } else {
    packets.push(
      mkp('finished', true, 30, 'PSH, ACK', 'TLS Finished: client verified the certificate and derived the keys', { record: 'Finished', encrypted: true, plaintext: 'Finished (verify_data)' }),
      mkp('request', true, 36, 'PSH, ACK', 'Application data (encrypted)', { record: 'ApplicationData', encrypted: true, plaintext: 'GET / HTTP/1.1\r\nHost: example.com' }),
      mkp('response', false, 42, 'PSH, ACK', 'Application data (encrypted)', { record: 'ApplicationData', encrypted: true, plaintext: 'HTTP/1.1 200 OK\r\nContent-Type: text/html' }),
    )
  }
  const caNode: NetNode = { id: 'ca', label: 'CA', kind: 'server', x: 760, y: 60, ip: '198.51.100.1' }
  const nodes: NetNode[] = [...lan.filter((n) => n.id !== 'pc2'), caNode].map((n) => (o.attacker && n.id === 'srv' ? { ...n, id: 'mitm', label: 'Mallory', x: 800, y: 230, ip: S[0] } : n))
  const trust: NetLink = { id: 'trust', a: 'ca', b: o.attacker ? 'mitm' : 'srv', latency: 1 }
  const links: NetLink[] = [...lanLinks.filter((l) => l.a !== 'pc2' && l.b !== 'pc2'), trust].map((l) => (o.attacker ? { ...l, a: l.a === 'srv' ? 'mitm' : l.a, b: l.b === 'srv' ? 'mitm' : l.b } : l))
  return { id, nameKey, descKey: nameKey.replace('.name', '.desc'), nodes, links, tls: cfg, packets: numbered(packets) }
}

export const tlsScenario: Scenario = { ...tlsSession('tls', 'scenario.tls.name', { cert: GOOD_CERT }), id: 'tls' }
/** The server's certificate ran out last year: a correctly validating client refuses it. */
export const tlsExpiredScenario = tlsSession('tls-expired', 'scenario.tlsexp.name', { cert: { ...GOOD_CERT, notAfter: '2025-03-01' } })
/** An attacker answers instead of the server, with a certificate for another name signed by a CA the client does not trust. */
export const tlsMitmScenario = tlsSession('tls-mitm', 'scenario.tlsmitm.name', { cert: { subject: 'evil.example.net', issuer: 'Mallory CA', notAfter: '2027-06-30' }, attacker: true })

/** Loading a web page end to end: DNS, then TCP, then TLS, then HTTP. Every step waits for the previous one. */
const webStep = 6 // 3 hops x 2 ticks on this path
const webSteps: [fwd: boolean, proto: 'DNS' | 'TCP', ports: [number, number], flags: string, payload: string][] = [
  [true, 'DNS', [53012, 53], '-', 'DNS query: A example.com?'],
  [false, 'DNS', [53, 53012], '-', 'DNS answer: example.com A 93.184.216.34'],
  [true, 'TCP', [49500, 443], 'SYN', 'TCP SYN to the address DNS just returned'],
  [false, 'TCP', [443, 49500], 'SYN, ACK', 'TCP SYN-ACK'],
  [true, 'TCP', [49500, 443], 'ACK', 'TCP ACK: connection established'],
  [true, 'TCP', [49500, 443], 'PSH, ACK', 'TLS ClientHello (SNI example.com)'],
  [false, 'TCP', [443, 49500], 'PSH, ACK', 'TLS ServerHello + certificate + Finished'],
  [true, 'TCP', [49500, 443], 'PSH, ACK', 'TLS Finished: keys derived, channel encrypted'],
  [true, 'TCP', [49500, 443], 'PSH, ACK', 'HTTP request (encrypted): GET / HTTP/1.1, Host: example.com'],
  [false, 'TCP', [443, 49500], 'PSH, ACK', 'HTTP response (encrypted): 200 OK, text/html'],
]
const webIds = ['dns-q', 'dns-a', 'syn', 'synack', 'ack', 'hello', 'server-hello', 'finished', 'get', 'ok']
export const webScenario: Scenario = {
  id: 'web',
  nameKey: 'scenario.web.name',
  descKey: 'scenario.web.desc',
  nodes: lan,
  links: lanLinks,
  packets: numbered(webSteps.map(([fwd, proto, ports, flags, payload], i) =>
    mk(`web-${webIds[i]}`, fwd ? FWD : BACK, i * webStep, fwd ? A : S, fwd ? S : A, [ports[0], ports[1], flags], proto, payload),
  )),
}

export const dnsScenario: Scenario = {
  id: 'dns',
  nameKey: 'scenario.dns.name',
  descKey: 'scenario.dns.desc',
  nodes: lan,
  links: lanLinks,
  packets: [
    mk('dns-q', ['pc1', 'sw', 'rt', 'srv'], 0, A, S, [53012, 53, '-'], 'DNS', 'Query: A example.com?'),
    mk('dns-r', ['srv', 'rt', 'sw', 'pc1'], 7, S, A, [53, 53012, '-'], 'DNS', 'Answer: example.com A 93.184.216.34'),
    mk('http', ['pc1', 'sw', 'rt', 'srv'], 14, A, S, [49153, 80, 'SYN'], 'TCP', 'First SYN to the resolved address'),
  ],
}

export const tcpLossScenario: Scenario = {
  id: 'tcp-loss',
  nameKey: 'scenario.loss.name',
  descKey: 'scenario.loss.desc',
  nodes: lan,
  links: lanLinks,
  packets: numbered([
    { ...mk('syn', ['pc1', 'sw', 'rt', 'srv'], 0, A, S, [49154, 80, 'SYN'], 'TCP', 'SYN (lost at the router)'), dropAtHop: 2 },
    mk('syn-r1', ['pc1', 'sw', 'rt', 'srv'], 10, A, S, [49154, 80, 'SYN'], 'TCP', 'SYN retransmission after timeout'),
    mk('synack', ['srv', 'rt', 'sw', 'pc1'], 17, S, A, [80, 49154, 'SYN, ACK'], 'TCP', 'SYN-ACK'),
    mk('ack', ['pc1', 'sw', 'rt', 'srv'], 24, A, S, [49154, 80, 'ACK'], 'TCP', 'ACK — connection established'),
  ]),
}

/** Same LAN, but the uplinks are slow: switch→router takes 6 ticks, router→server 8. */
const slowLinks = lanLinks.map((l) => (l.id === 'l3' ? { ...l, latency: 6 } : l.id === 'l4' ? { ...l, latency: 8 } : l))

export const wanScenario: Scenario = {
  id: 'wan',
  nameKey: 'scenario.wan.name',
  descKey: 'scenario.wan.desc',
  nodes: lan,
  links: slowLinks,
  packets: [
    mk('w-syn', ['pc1', 'sw', 'rt', 'srv'], 0, A, S, [49156, 80, 'SYN'], 'TCP', 'SYN over the slow WAN'),
    mk('w-synack', ['srv', 'rt', 'sw', 'pc1'], 17, S, A, [80, 49156, 'SYN, ACK'], 'TCP', 'SYN-ACK'),
    mk('w-ack', ['pc1', 'sw', 'rt', 'srv'], 34, A, S, [49156, 80, 'ACK'], 'TCP', 'ACK — one RTT is 32 ticks'),
    mk('w-lan', ['pc2', 'sw', 'pc1'], 0, B, A, [5353, 5353, '-'], 'UDP', 'LAN traffic stays fast'),
  ],
}

export const lossyScenario: Scenario = {
  id: 'lossy',
  nameKey: 'scenario.lossy.name',
  descKey: 'scenario.lossy.desc',
  nodes: lan,
  links: lanLinks.map((l) => (l.id === 'l3' ? { ...l, loss: 0.4 } : l)),
  packets: [
    { ...mk('l-syn', ['pc1', 'sw', 'rt', 'srv'], 0, A, S, [49157, 80, 'SYN'], 'TCP', 'SYN'), lossExempt: true },
    { ...mk('l-synack', ['srv', 'rt', 'sw', 'pc1'], 7, S, A, [80, 49157, 'SYN, ACK'], 'TCP', 'SYN-ACK'), lossExempt: true },
    { ...mk('l-ack', ['pc1', 'sw', 'rt', 'srv'], 14, A, S, [49157, 80, 'ACK'], 'TCP', 'ACK'), lossExempt: true },
    ...[1, 2, 3, 4, 5].map((n) =>
      mk(`seg${n}`, ['pc1', 'sw', 'rt', 'srv'], 21 + (n - 1) * 3, A, S, [49157, 80, 'PSH, ACK'], 'TCP', `segment ${n}`),
    ),
  ],
}

export const windowScenario: Scenario = {
  id: 'window',
  nameKey: 'scenario.window.name',
  descKey: 'scenario.window.desc',
  nodes: lan,
  links: lanLinks.map((l) => (l.id === 'l3' ? { ...l, loss: 0.15 } : l)),
  packets: [],
  flows: [{ id: 'f', src: 'pc1', dst: 'srv', segments: 12, window: 4, start: 0 }],
}

export const congestionScenario: Scenario = {
  id: 'congestion',
  nameKey: 'scenario.cong.name',
  descKey: 'scenario.cong.desc',
  nodes: lan,
  links: lanLinks.map((l) => (l.id === 'l3' ? { ...l, loss: 0.06 } : l)),
  packets: [],
  flows: [{ id: 'c', src: 'pc1', dst: 'srv', segments: 40, window: 16, start: 0, congestion: true }],
}

export const bottleneckScenario: Scenario = {
  id: 'bottleneck',
  nameKey: 'scenario.bottleneck.name',
  descKey: 'scenario.bottleneck.desc',
  nodes: lan,
  // switch -> router transmits one packet per 3 ticks and buffers at most 5: congestion without random loss
  links: lanLinks.map((l) => (l.id === 'l3' ? { ...l, serviceTicks: 3, queueLimit: 5 } : l)),
  packets: [],
  flows: [{ id: 'b', src: 'pc1', dst: 'srv', segments: 40, window: 24, start: 0, congestion: true }],
}

export const sharedScenario: Scenario = {
  id: 'shared',
  nameKey: 'scenario.shared.name',
  descKey: 'scenario.shared.desc',
  nodes: lan,
  links: lanLinks.map((l) => (l.id === 'l3' ? { ...l, serviceTicks: 3, queueLimit: 8 } : l)),
  packets: [],
  flows: [
    { id: 'a', src: 'pc1', dst: 'srv', segments: 40, window: 20, start: 0, congestion: true },
    { id: 'b', src: 'pc2', dst: 'srv', segments: 40, window: 20, start: 12, congestion: true },
  ],
}

export const udpScenario: Scenario = {
  id: 'udp',
  nameKey: 'scenario.udp.name',
  descKey: 'scenario.udp.desc',
  nodes: lan,
  // the link carries one packet per 3 ticks; the UDP source alone takes 3/4 of that and never backs off
  links: lanLinks.map((l) => (l.id === 'l3' ? { ...l, serviceTicks: 3, queueLimit: 8 } : l)),
  packets: [],
  flows: [
    { id: 'u', src: 'pc2', dst: 'srv', segments: 80, window: 1, start: 0, kind: 'udp', interval: 4 },
    { id: 't', src: 'pc1', dst: 'srv', segments: 30, window: 16, start: 6, congestion: true },
  ],
}

/**
 * The same 20 segments over two identical lossy links, one carried by TCP and one by UDP. Raise the loss
 * slider: TCP keeps retransmitting until everything arrives (slower), UDP finishes on time but with holes.
 */
export const splitScenario: Scenario = {
  id: 'split',
  nameKey: 'scenario.split.name',
  descKey: 'scenario.split.desc',
  nodes: [
    { id: 'tc', label: 'TCP client', kind: 'host', x: 120, y: 160, ip: '10.0.1.1' },
    { id: 'ts', label: 'TCP server', kind: 'server', x: 720, y: 160, ip: '10.0.1.2' },
    { id: 'uc', label: 'UDP client', kind: 'host', x: 120, y: 400, ip: '10.0.2.1' },
    { id: 'us', label: 'UDP server', kind: 'server', x: 720, y: 400, ip: '10.0.2.2' },
  ],
  links: [
    { id: 'lt', a: 'tc', b: 'ts', latency: 6 },
    { id: 'lu', a: 'uc', b: 'us', latency: 6 },
  ],
  packets: [],
  flows: [
    { id: 'tcp', src: 'tc', dst: 'ts', segments: 20, window: 4, start: 0 },
    { id: 'udp', src: 'uc', dst: 'us', segments: 20, window: 1, start: 0, kind: 'udp', interval: 3 },
  ],
  compare: { a: 'tcp', b: 'udp' },
}

const traceBase: Scenario = {
  id: 'traceroute',
  nameKey: 'scenario.trace.name',
  descKey: 'scenario.trace.desc',
  nodes: [
    { id: 'pc1', label: 'PC-1', kind: 'host', x: 100, y: 230, ip: A[0] },
    { id: 'sw', label: 'Switch', kind: 'switch', x: 300, y: 230 },
    { id: 'r1', label: 'Router-1', kind: 'router', x: 500, y: 230, ip: '10.0.0.1' },
    // no IP: this router drops expired packets silently, like a hop that shows "* * *" in traceroute
    { id: 'r2', label: 'Router-2', kind: 'router', x: 700, y: 230 },
    { id: 'srv', label: 'Web', kind: 'server', x: 900, y: 230, ip: S[0] },
  ],
  links: [
    { id: 'l1', a: 'pc1', b: 'sw' },
    { id: 'l2', a: 'sw', b: 'r1' },
    { id: 'l3', a: 'r1', b: 'r2' },
    { id: 'l4', a: 'r2', b: 'srv' },
  ],
  packets: [],
}
export const tracerouteScenario: Scenario = { ...traceBase, packets: traceroute(traceBase, 'pc1', 'srv') }

const loopBase: Scenario = {
  id: 'ttl-loop',
  nameKey: 'scenario.loop.name',
  descKey: 'scenario.loop.desc',
  nodes: [
    { id: 'pc1', label: 'PC-1', kind: 'host', x: 100, y: 230, ip: A[0] },
    {
      id: 'r1', label: 'Router-1', kind: 'router', x: 400, y: 230, ip: '10.0.0.1',
      routes: [{ prefix: '10.0.0.0/24', via: 'pc1' }, { prefix: '93.184.216.0/24', via: 'r2' }],
    },
    {
      // misconfigured: the route for the server's network points back at Router-1 instead of the server
      id: 'r2', label: 'Router-2', kind: 'router', x: 700, y: 140, ip: '10.0.1.1',
      routes: [{ prefix: '93.184.216.0/24', via: 'r1' }],
    },
    { id: 'srv', label: 'Web', kind: 'server', x: 1000, y: 140, ip: S[0] },
  ],
  links: [
    { id: 'l1', a: 'pc1', b: 'r1' },
    { id: 'l2', a: 'r1', b: 'r2' },
    { id: 'l3', a: 'r2', b: 'srv' },
  ],
  packets: [],
}
export const ttlLoopScenario: Scenario = { ...loopBase, packets: ttlLoop(loopBase, 'pc1', ['r1', 'r2'], S[0], 6) }

const fwd = ['pc1', 'sw', 'rt', 'srv']
const back = [...fwd].reverse()

/** The SYN-ACK is lost: the server's own timer resends it, and the client's SYN timer fires too. */
export const synackLossScenario: Scenario = {
  id: 'tcp-synack-loss',
  nameKey: 'scenario.synackloss.name',
  descKey: 'scenario.synackloss.desc',
  nodes: lan,
  links: lanLinks,
  packets: numbered([
    mk('sl-syn', fwd, 0, A, S, [49160, 80, 'SYN'], 'TCP', 'SYN'),
    { ...mk('sl-synack', back, 6, S, A, [80, 49160, 'SYN, ACK'], 'TCP', 'SYN-ACK (lost at the router)'), dropAtHop: 1 },
    // the client has heard nothing: its SYN timer fires first and the duplicate SYN reaches the server
    mk('sl-syn-r1', fwd, 10, A, S, [49160, 80, 'SYN'], 'TCP', 'SYN retransmission (client timer): the server already has this connection'),
    // the server's SYN-ACK timer fires: this one gets through
    mk('sl-synack-r1', back, 16, S, A, [80, 49160, 'SYN, ACK'], 'TCP', 'SYN-ACK retransmission (server timer)'),
    mk('sl-ack', fwd, 22, A, S, [49160, 80, 'ACK'], 'TCP', 'ACK: connection established at last'),
  ]),
}

/** The server process dies mid-connection: instead of the response the client receives a RST. */
export const rstScenario: Scenario = {
  id: 'tcp-rst',
  nameKey: 'scenario.rst.name',
  descKey: 'scenario.rst.desc',
  nodes: lan,
  links: lanLinks,
  packets: numbered([
    mk('r-syn', fwd, 0, A, S, [49161, 80, 'SYN'], 'TCP', 'SYN'),
    mk('r-synack', back, 6, S, A, [80, 49161, 'SYN, ACK'], 'TCP', 'SYN-ACK'),
    mk('r-ack', fwd, 12, A, S, [49161, 80, 'ACK'], 'TCP', 'ACK'),
    mk('r-get', fwd, 18, A, S, [49161, 80, 'PSH, ACK'], 'TCP', 'GET /report HTTP/1.1'),
    mk('r-rst', back, 24, S, A, [80, 49161, 'RST, ACK'], 'TCP', 'RST: the server process crashed, the connection is torn down at once (no FIN, no response)'),
  ]),
}

export const tcpSessionScenario: Scenario = {
  id: 'tcp-session',
  nameKey: 'scenario.session.name',
  descKey: 'scenario.session.desc',
  nodes: lan,
  links: lanLinks,
  packets: numbered([
    mk('s-syn', fwd, 0, A, S, [49155, 80, 'SYN'], 'TCP', 'SYN'),
    mk('s-synack', back, 7, S, A, [80, 49155, 'SYN, ACK'], 'TCP', 'SYN-ACK'),
    mk('s-ack', fwd, 14, A, S, [49155, 80, 'ACK'], 'TCP', 'ACK'),
    mk('s-data', fwd, 21, A, S, [49155, 80, 'PSH, ACK'], 'TCP', 'GET / HTTP/1.1'),
    mk('s-dack', back, 28, S, A, [80, 49155, 'ACK'], 'TCP', 'ACK for the request'),
    mk('s-fin1', fwd, 35, A, S, [49155, 80, 'FIN, ACK'], 'TCP', 'Client closes: FIN'),
    mk('s-ack1', back, 42, S, A, [80, 49155, 'ACK'], 'TCP', 'ACK for FIN'),
    mk('s-fin2', back, 49, S, A, [80, 49155, 'FIN, ACK'], 'TCP', 'Server closes: FIN'),
    mk('s-ack2', fwd, 56, A, S, [49155, 80, 'ACK'], 'TCP', 'Last ACK'),
  ]),
}

/** RIP-style distance-vector routing: four routers, each owning one network, learn the rest from periodic updates. */
const ripNodes: Scenario['nodes'] = [
  { id: 'r1', label: 'R1', kind: 'router', x: 420, y: 260, ip: '10.255.0.1', connected: '10.1.0.0/24' },
  { id: 'r2', label: 'R2', kind: 'router', x: 650, y: 260, ip: '10.255.0.2', connected: '10.2.0.0/24' },
  { id: 'r3', label: 'R3', kind: 'router', x: 650, y: 480, ip: '10.255.0.3', connected: '10.3.0.0/24' },
  { id: 'r4', label: 'R4', kind: 'router', x: 860, y: 480, ip: '10.255.0.4', connected: '10.4.0.0/24' },
]
const ripLinks: Scenario['links'] = [
  { id: 'k1', a: 'r1', b: 'r2' },
  { id: 'k2', a: 'r2', b: 'r3' },
  { id: 'k3', a: 'r3', b: 'r4' },
  { id: 'k4', a: 'r1', b: 'r3', downAt: 20 }, // shortcut: it fails at tick 20; see RIP_TIMEOUT: R1 reaches R3 (and R4 behind it) in fewer hops than via R2
]
export const ripScenario: Scenario = {
  id: 'rip',
  nameKey: 'scenario.rip.name',
  descKey: 'scenario.rip.desc',
  nodes: ripNodes,
  links: ripLinks,
  packets: ripUpdates(ripNodes, ripLinks, 8, 8),
}

/**
 * Firewall lab: a client behind a packet filter talks to four services. For each service the client
 * sends a request (TCP SYN or a UDP datagram); if the firewall lets it through, the server answers.
 */
const FW_SERVICES = [
  { id: 'web', label: 'Web :443', proto: 'TCP', port: 443, ip: '203.0.113.10', y: 90 },
  { id: 'ssh', label: 'SSH :22', proto: 'TCP', port: 22, ip: '203.0.113.22', y: 230 },
  { id: 'game', label: 'Game :27015', proto: 'UDP', port: 27015, ip: '203.0.113.27', y: 370 },
  { id: 'dns', label: 'DNS :53', proto: 'UDP', port: 53, ip: '203.0.113.53', y: 510 },
] as const
const FW_CLIENT: [string, string] = ['10.0.0.11', 'aa:00:00:00:00:11']
const fwMac = (ip: string): string => `bb:00:00:00:00:${Number(ip.split('.')[3]).toString(16).padStart(2, '0')}`
const fwNodes: Scenario['nodes'] = [
  { id: 'pc1', label: 'Client', kind: 'host', x: 80, y: 300, ip: FW_CLIENT[0] },
  { id: 'fw', label: 'Firewall', kind: 'router', x: 330, y: 300, ip: '10.0.0.1' },
  ...FW_SERVICES.map((v) => ({ id: v.id, label: v.label.split(' ')[0], kind: 'server' as const, x: 620, y: v.y, ip: v.ip })),
]
const fwLinks: Scenario['links'] = [
  { id: 'f0', a: 'pc1', b: 'fw' },
  ...FW_SERVICES.map((v, i) => ({ id: `f${i + 1}`, a: 'fw', b: v.id })),
]
const fwPackets = (): PacketSpec[] =>
  numbered(
    FW_SERVICES.flatMap((v, i): PacketSpec[] => {
      const t0 = i * 14
      const dst: [string, string] = [v.ip, fwMac(v.ip)]
      const to = ['pc1', 'fw', v.id], from = [v.id, 'fw', 'pc1']
      const port = 49200 + i
      if (v.proto === 'TCP')
        return [
          mk(`${v.id}-syn`, to, t0, FW_CLIENT, dst, [port, v.port, 'SYN'], 'TCP', `TCP SYN to ${v.label}`),
          { ...mk(`${v.id}-synack`, from, t0 + 4, dst, FW_CLIENT, [v.port, port, 'SYN, ACK'], 'TCP', 'SYN-ACK'), dependsOn: `${v.id}-syn` },
          { ...mk(`${v.id}-ack`, to, t0 + 8, FW_CLIENT, dst, [port, v.port, 'ACK'], 'TCP', 'ACK: connection established'), dependsOn: `${v.id}-synack` },
        ]
      return [
        mk(`${v.id}-req`, to, t0, FW_CLIENT, dst, [port, v.port, '-'], 'UDP', `UDP datagram to ${v.label}`),
        { ...mk(`${v.id}-rsp`, from, t0 + 4, dst, FW_CLIENT, [v.port, port, '-'], 'UDP', 'UDP reply'), dependsOn: `${v.id}-req` },
      ]
    }),
  )
const fwScenario = (id: string, key: string, rules: Omit<import('./types').FwRule, 'id'>[], defaultAction: import('./types').FwAction): Scenario => ({
  id,
  nameKey: `scenario.${key}.name`,
  descKey: `scenario.${key}.desc`,
  nodes: fwNodes,
  links: fwLinks,
  packets: fwPackets(),
  firewall: { node: 'fw', untrusted: 'pc1', defaultAction, rules: rules.map((r, i) => ({ ...r, id: `r${i + 1}` })) },
})
/** Everything is closed except what is explicitly allowed. */
export const fwDefaultDenyScenario = fwScenario('fw-default-deny', 'fwdeny', [{ protocol: 'TCP', port: 443, action: 'ALLOW' }], 'DROP')
/** A campus network: HTTPS is open, UDP is blocked outright, SSH is refused loudly instead of silently. */
export const fwCampusScenario = fwScenario(
  'fw-campus',
  'fwcampus',
  [
    { protocol: 'TCP', port: 443, action: 'ALLOW' },
    { protocol: 'TCP', port: 22, action: 'REJECT' },
    { protocol: 'UDP', port: null, action: 'DROP' },
  ],
  'ALLOW',
)
/** The classic mistake: a broad DROP above a specific ALLOW. The ALLOW never gets a chance. */
export const fwOrderScenario = fwScenario(
  'fw-order',
  'fworder',
  [
    { protocol: 'TCP', port: null, action: 'DROP' },
    { protocol: 'TCP', port: 443, action: 'ALLOW' },
  ],
  'ALLOW',
)

/** DNS lab: a stub client, a recursive resolver and the three levels of authoritative servers. */
const dnsLabBase: Scenario = {
  id: 'dns-lab',
  nameKey: 'scenario.dnscold.name',
  descKey: 'scenario.dnscold.desc',
  dns: { client: 'cl', resolver: 'rs', root: 'root', tld: 'tld', auth: 'auth' },
  nodes: [
    { id: 'cl', label: 'Client', kind: 'host', x: 90, y: 300, ip: '192.168.1.10' },
    { id: 'rs', label: 'Resolver', kind: 'server', x: 340, y: 300, ip: '1.1.1.1' },
    { id: 'root', label: 'Root', kind: 'server', x: 640, y: 110, ip: '198.41.0.4' },
    { id: 'tld', label: '.com TLD', kind: 'server', x: 640, y: 300, ip: '192.5.6.30' },
    { id: 'auth', label: 'example.com', kind: 'server', x: 640, y: 490, ip: '199.43.135.53' },
  ],
  links: [
    { id: 'd1', a: 'cl', b: 'rs', latency: 2 },
    { id: 'd2', a: 'rs', b: 'root', latency: 6 },
    { id: 'd3', a: 'rs', b: 'tld', latency: 5 },
    { id: 'd4', a: 'rs', b: 'auth', latency: 4 },
  ],
  packets: [],
}
/** Run lookups one after another; each starts `after` ticks past the end of everything so far. */
const dnsLab = (id: string, key: string, lookups: { name: string; after: number; bypassClient?: boolean }[]): Scenario => {
  let s: Scenario = { ...dnsLabBase, id, nameKey: `scenario.${key}.name`, descKey: `scenario.${key}.desc` }
  lookups.forEach((l, i) => {
    const end = Math.max(0, ...s.packets.map((p) => arrivalOf(s, p, lastHopOf(p))))
    const r = dnsLookup(s, l.name, s.packets.length ? end + l.after : l.after, { prefix: `l${i + 1}`, bypassClient: l.bypassClient })
    s = { ...s, packets: [...s.packets, ...r.packets] }
  })
  return s
}
/** Nothing is cached: client -> resolver -> root -> TLD -> authoritative and all the way back. */
export const dnsColdScenario = dnsLab('dns-cold', 'dnscold', [{ name: 'example.com', after: 0 }])
/** A second client asks within the TTL: the resolver answers from its cache, no trip to the servers. */
export const dnsCacheScenario = dnsLab('dns-cache', 'dnscache', [{ name: 'example.com', after: 0 }, { name: 'example.com', after: 8, bypassClient: true }])
/** The A record expires after TTL.a but the delegations live on: the resolver goes straight to the authoritative server. */
export const dnsTtlScenario = dnsLab('dns-ttl', 'dnsttl', [{ name: 'example.com', after: 0 }, { name: 'example.com', after: TTL.a + 10 }])
/** A name that does not exist: the authoritative server says NXDOMAIN. */
export const dnsNxScenario = dnsLab('dns-nx', 'dnsnx', [{ name: 'missing.example.com', after: 0 }])

export const scenarios: Scenario[] = [placeholderScenario, arpScenario, dhcpScenario, natScenario, dnsScenario, tcpLossScenario, tcpSessionScenario, synackLossScenario, rstScenario, tlsScenario, tlsExpiredScenario, tlsMitmScenario, webScenario, wanScenario, lossyScenario, windowScenario, congestionScenario, bottleneckScenario, sharedScenario, udpScenario, splitScenario, tracerouteScenario, ttlLoopScenario, ripScenario, fwDefaultDenyScenario, fwCampusScenario, fwOrderScenario, dnsColdScenario, dnsCacheScenario, dnsTtlScenario, dnsNxScenario]
