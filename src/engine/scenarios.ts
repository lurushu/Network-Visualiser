import { traceroute, ttlLoop } from './icmp'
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
  packets: [
    { ...mk('syn-1', ['pc1', 'sw', 'rt', 'srv'], 0, A, S, [49154, 80, 'SYN'], 'TCP', 'SYN (lost at the router)'), dropAtHop: 2 },
    mk('syn-2', ['pc1', 'sw', 'rt', 'srv'], 10, A, S, [49154, 80, 'SYN'], 'TCP', 'SYN retransmission after timeout'),
    mk('synack', ['srv', 'rt', 'sw', 'pc1'], 17, S, A, [80, 49154, 'SYN, ACK'], 'TCP', 'SYN-ACK'),
    mk('ack', ['pc1', 'sw', 'rt', 'srv'], 24, A, S, [49154, 80, 'ACK'], 'TCP', 'ACK — connection established'),
  ],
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

export const tcpSessionScenario: Scenario = {
  id: 'tcp-session',
  nameKey: 'scenario.session.name',
  descKey: 'scenario.session.desc',
  nodes: lan,
  links: lanLinks,
  packets: [
    mk('s-syn', fwd, 0, A, S, [49155, 80, 'SYN'], 'TCP', 'SYN'),
    mk('s-synack', back, 7, S, A, [80, 49155, 'SYN, ACK'], 'TCP', 'SYN-ACK'),
    mk('s-ack', fwd, 14, A, S, [49155, 80, 'ACK'], 'TCP', 'ACK'),
    mk('s-data', fwd, 21, A, S, [49155, 80, 'PSH, ACK'], 'TCP', 'GET / HTTP/1.1'),
    mk('s-dack', back, 28, S, A, [80, 49155, 'ACK'], 'TCP', 'ACK for the request'),
    mk('s-fin1', fwd, 35, A, S, [49155, 80, 'FIN, ACK'], 'TCP', 'Client closes: FIN'),
    mk('s-ack1', back, 42, S, A, [80, 49155, 'ACK'], 'TCP', 'ACK for FIN'),
    mk('s-fin2', back, 49, S, A, [80, 49155, 'FIN, ACK'], 'TCP', 'Server closes: FIN'),
    mk('s-ack2', fwd, 56, A, S, [49155, 80, 'ACK'], 'TCP', 'Last ACK'),
  ],
}

export const scenarios: Scenario[] = [placeholderScenario, arpScenario, dhcpScenario, dnsScenario, tcpLossScenario, tcpSessionScenario, wanScenario, lossyScenario, windowScenario, congestionScenario, bottleneckScenario, sharedScenario, udpScenario, tracerouteScenario, ttlLoopScenario]
