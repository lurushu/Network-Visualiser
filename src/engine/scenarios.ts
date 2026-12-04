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
    l3: { srcIp: src[0], dstIp: dst[0], protocol: proto, ttl: 64 - (path.length - 1) },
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
    { id: 'rt', label: 'Router', kind: 'router', x: 560, y: 230 },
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

export const scenarios: Scenario[] = [placeholderScenario]
