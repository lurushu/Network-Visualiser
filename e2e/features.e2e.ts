import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`))
  ;(page as Page & { problems: string[] }).problems = problems
  await page.goto('/')
})
test.afterEach(async ({ page }) => {
  expect((page as Page & { problems: string[] }).problems).toEqual([])
})

const stage = (page: Page) => page.locator('main svg').first()
const scenarioButton = (page: Page, name: RegExp | string) => page.getByRole('button', { name })
const tick = (page: Page) => page.getByText(/^\d+\.\d \/ \d+$/)
const step = async (page: Page, n: number) => {
  for (let i = 0; i < n; i++) await page.keyboard.press('ArrowRight')
}

test('modules filter the scenario list and are remembered', async ({ page }) => {
  await page.getByRole('button', { name: 'DNS & ARP' }).click()
  await expect(scenarioButton(page, /ARP Resolution/)).toBeVisible()
  await expect(scenarioButton(page, /DNS Lookup/)).toBeVisible()
  await expect(scenarioButton(page, /UDP vs TCP/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'DNS & ARP' })).toHaveAttribute('aria-current', 'page')
  await page.reload()
  await expect(page.getByRole('button', { name: 'DNS & ARP' })).toHaveAttribute('aria-current', 'page')
  await expect(scenarioButton(page, /UDP vs TCP/)).toHaveCount(0)
  await page.getByRole('button', { name: 'Network Overview' }).click()
  await expect(scenarioButton(page, /UDP vs TCP/)).toBeVisible()
})

/** Jump to the end, then check that the closing side lingers in TIME_WAIT before both ends are CLOSED. */
async function expectTimeWaitThenClosed(page: Page) {
  const slider = page.getByRole('slider', { name: 'Tick' })
  const max = Number(await slider.getAttribute('max'))
  await slider.fill(String(max)) // the end of the timeline, which now includes the TIME_WAIT timer
  await expect(stage(page).getByText('CLOSED')).toHaveCount(2) // TIME_WAIT has run out: both ends CLOSED
  await slider.fill(String(max - 5)) // 5 ticks before the timer runs out
  await expect(stage(page).getByText('TIME_WAIT')).toBeVisible()
  await expect(stage(page).getByText('CLOSED')).toHaveCount(1) // only the passive side
}

test('a full TCP session ends in TIME_WAIT then CLOSED', async ({ page }) => {
  await page.getByRole('button', { name: 'TCP & Transport' }).click()
  await scenarioButton(page, /Full TCP session/).click()
  await expectTimeWaitThenClosed(page)
})

test('zoom with the wheel and fit restore the view', async ({ page }) => {
  const g = stage(page).locator('g').first()
  const before = await g.getAttribute('transform')
  await stage(page).hover()
  await page.mouse.wheel(0, -400)
  await expect(g).not.toHaveAttribute('transform', before!)
  await page.getByRole('button', { name: 'Fit', exact: true }).click()
  await expect(g).toHaveAttribute('transform', before!)
})

test('topology editor: add, rename and delete a node', async ({ page }) => {
  await page.getByRole('button', { name: 'Edit topology' }).click()
  await page.getByRole('button', { name: '+ Host' }).click()
  await expect(stage(page).getByText('Host-3', { exact: true })).toBeVisible()
  await expect(page.getByText('Properties')).toBeVisible() // new node is selected
  const name = page.getByLabel('Name')
  await name.fill('Core')
  await name.press('Enter')
  await expect(stage(page).getByText('Core', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(stage(page).getByText('Core', { exact: true })).toHaveCount(0)
})

test('topology editor: link two nodes and send a ping through the new path', async ({ page }) => {
  await page.getByRole('button', { name: 'Edit topology' }).click()
  await page.getByRole('button', { name: '+ Host' }).click()
  await page.getByRole('button', { name: 'Link', exact: true }).click()
  await stage(page).getByText('Host-3', { exact: true }).click()
  await stage(page).getByText('Switch', { exact: true }).click()
  await page.getByRole('button', { name: 'Edit topology' }).click() // leave edit mode
  await page.getByText('Ping / traceroute').click()
  const diag = page.locator('details', { hasText: 'Ping / traceroute' })
  await diag.getByLabel('From').selectOption({ label: 'Host-3 (10.0.0.100)' })
  await diag.getByRole('button', { name: 'Ping', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Packet Inspector' })).toBeVisible()
  await expect(page.getByText('#ping1')).toBeVisible()
  await expect(page.getByText('ping reply').first().or(page.getByText('ping').first())).toBeVisible()
})

test('unsaved edits ask before switching scenario; cancelling keeps them', async ({ page }) => {
  await page.getByRole('button', { name: 'Edit topology' }).click()
  await page.getByRole('button', { name: '+ Host' }).click()
  await expect(stage(page).getByText('Host-3', { exact: true })).toBeVisible()

  let message = ''
  page.once('dialog', async (d) => {
    message = d.message()
    await d.dismiss()
  })
  await scenarioButton(page, /Basic LAN/).click()
  expect(message).toContain('unsaved edits')
  await expect(stage(page).getByText('Host-3', { exact: true })).toBeVisible() // still there

  page.once('dialog', (d) => d.accept())
  await scenarioButton(page, /Basic LAN/).click()
  await expect(stage(page).getByText('Host-3', { exact: true })).toHaveCount(0) // discarded
})

test('JSON export downloads a valid scenario and import loads it back', async ({ page }) => {
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export JSON' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('placeholder.scenario.json')
  const json = JSON.parse(await readFile((await file.path())!, 'utf8'))
  expect(json).toMatchObject({ format: 'network-visualiser/scenario', version: 1, scenario: { id: 'placeholder' } })

  json.scenario.id = 'my-lab'
  json.scenario.name = 'My imported lab'
  await page.locator('input[type=file]').setInputFiles({ name: 'lab.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) })
  await expect(page.getByText('My imported lab')).toBeVisible()
  await expect(page.getByText('Loaded from a JSON file')).toBeVisible()
})

test('importing an invalid file shows the reason and keeps the current scenario', async ({ page }) => {
  await page.locator('input[type=file]').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"nope":true}') })
  await expect(page.getByText('Invalid scenario file:')).toBeVisible()
  await expect(page.getByText('missing format')).toBeVisible()
  await expect(stage(page).getByText('PC-1', { exact: true })).toBeVisible()
})

test('starting a congestion-controlled transfer shows stats and the cwnd chart', async ({ page }) => {
  await page.getByText('Start TCP transfer').click()
  await page.getByRole('button', { name: 'Start transfer' }).click()
  await expect(page.getByText('Flow statistics')).toBeVisible()
  await expect(page.getByRole('row', { name: /^u1/ })).toBeVisible()
  await expect(page.getByText('Congestion window')).toBeVisible()
  await expect(page.getByRole('img', { name: 'Congestion window' })).toBeVisible()
})

test('traceroute scenario: a TTL expiry shows up in the event log and on the stage', async ({ page }) => {
  await scenarioButton(page, /Traceroute/).click()
  await step(page, 5) // first probe (TTL=1) dies at Router-1 at tick 4
  await expect(page.getByText(/TTL expired at r1/)).toBeVisible()
  await expect(stage(page).getByText('TTL=0')).toBeVisible()
})

test('routing loop scenario shows the routing tables counting every pass', async ({ page }) => {
  await scenarioButton(page, /Routing loop/).click()
  await page.getByRole('button', { name: '4x', exact: true }).click()
  await page.getByRole('button', { name: 'Play' }).click()
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Routing table · Router-1')).toBeVisible()
  await expect(page.getByText('3×').first()).toBeVisible() // Router-1 forwarded the looping packet three times
})

test('regression: clicking a node in edit mode selects it (pointer capture used to swallow the click)', async ({ page }) => {
  await page.getByRole('button', { name: 'Edit topology' }).click()
  await expect(page.getByText('Properties')).toHaveCount(0)
  await stage(page).getByText('Switch', { exact: true }).click()
  await expect(page.getByText('Properties')).toBeVisible()
  await expect(page.getByLabel('Name')).toHaveValue('Switch')
  await stage(page).getByText('Router', { exact: true }).click()
  await expect(page.getByLabel('Name')).toHaveValue('Router')
  // clicking empty canvas clears the selection
  await stage(page).click({ position: { x: 40, y: 400 } })
  await expect(page.getByText('Properties')).toHaveCount(0)
})

test('regression: the link tool connects two nodes and the new path carries traffic', async ({ page }) => {
  await page.getByRole('button', { name: 'Edit topology' }).click()
  const links = stage(page).locator('g > g > line:not([stroke="transparent"])')
  const before = await links.count()
  await page.getByRole('button', { name: '+ Host' }).click()
  await page.getByRole('button', { name: 'Link', exact: true }).click()
  await stage(page).getByText('Host-3', { exact: true }).click()
  await expect(page.getByText('Now click the second node')).toBeVisible()
  await stage(page).getByText('Switch', { exact: true }).click()
  await expect(links).toHaveCount(before + 1)
  await page.getByRole('button', { name: 'Edit topology' }).click()
  await page.getByText('Ping / traceroute').click()
  const diag = page.locator('details', { hasText: 'Ping / traceroute' })
  await diag.getByLabel('From').selectOption({ label: 'Host-3 (10.0.0.100)' })
  await diag.getByRole('button', { name: 'Ping', exact: true }).click()
  await expect(page.getByText('No path between these nodes.')).toHaveCount(0)
  await expect(page.getByText('#ping1')).toBeVisible()
})

test('regression: a new node does not land on top of an existing node or link', async ({ page }) => {
  await page.getByRole('button', { name: 'Edit topology' }).click()
  await page.getByRole('button', { name: '+ Host' }).click()
  const box = async (label: string) => (await stage(page).getByText(label, { exact: true }).boundingBox())!
  const [host, sw, rt] = [await box('Host-3'), await box('Switch'), await box('Router')]
  const centre = (b: { x: number; y: number; width: number; height: number }) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
  const h = centre(host)
  for (const other of [centre(sw), centre(rt)]) expect(Math.hypot(h.x - other.x, h.y - other.y)).toBeGreaterThan(60)
  // not on the switch—router segment either (they share a y: the segment is horizontal on screen)
  const [a, b] = [centre(sw), centre(rt)]
  const onSegment = h.x > a.x && h.x < b.x && Math.abs(h.y - a.y) < 25
  expect(onSegment).toBe(false)
})

test('layout: the page never scrolls and the packet inspector is visible without scrolling', async ({ page }) => {
  const m = await page.evaluate(() => ({ doc: document.documentElement.scrollHeight, win: window.innerHeight }))
  expect(m.doc).toBeLessThanOrEqual(m.win)
  const heading = await page.getByRole('heading', { name: 'Packet Inspector' }).boundingBox()
  expect(heading!.y).toBeGreaterThan(0)
  expect(heading!.y + heading!.height).toBeLessThanOrEqual(m.win)
  // the long control column scrolls by itself instead of pushing the inspector away
  const scrolls = await page.getByText('Controls', { exact: true }).evaluate((el) => {
    let n: HTMLElement | null = el as HTMLElement
    while (n && !(n.scrollHeight > n.clientHeight && getComputedStyle(n).overflowY === 'auto')) n = n.parentElement
    return Boolean(n)
  })
  expect(scrolls).toBe(true)
})

test('DHCP scenario: lives in the DNS & ARP module and its packets show the pre-lease addresses', async ({ page }) => {
  await page.getByRole('button', { name: 'DNS & ARP' }).click()
  await page.getByRole('button', { name: /DHCP Lease/ }).click()
  await page.getByRole('button', { name: 'Step', exact: true }).click()
  await page.getByRole('button', { name: /^Packet dhcp-discover/ }).first().focus()
  await page.keyboard.press('Enter')
  const insp = page.getByRole('region', { name: 'Packet Inspector' })
  await expect(insp.getByText('0.0.0.0')).toBeVisible()
  await expect(insp.getByText('255.255.255.255')).toBeVisible()
  await expect(insp.getByText('ff:ff:ff:ff:ff:ff').first()).toBeVisible()
})

test('NAT scenario: the table fills in as translated packets leave the router', async ({ page }) => {
  await page.getByRole('button', { name: 'DNS & ARP' }).click()
  await page.getByRole('button', { name: /NAT \/ PAT/ }).click()
  await expect(page.getByText('NAT table', { exact: false }).first()).toBeVisible()
  await expect(page.getByText('203.0.113.5:61001')).toHaveCount(0)
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Step', exact: true }).click()
  await expect(page.getByText(':61001').first()).toBeVisible()
  await expect(page.getByText('10.0.0.11:49200').first()).toBeVisible()
})

test('a transfer started with "Close with FIN" lingers in TIME_WAIT and then lets go of it', async ({ page }) => {
  await page.getByText('Start TCP transfer').click()
  await page.getByLabel('Close with FIN when done').check()
  await page.getByRole('button', { name: 'Start transfer' }).click()
  const slider = page.getByRole('slider', { name: 'Tick' })
  const max = Number(await slider.getAttribute('max'))
  await slider.fill(String(max - 5)) // the timer is still running
  await expect(stage(page).getByText('TIME_WAIT')).toBeVisible()
  await slider.fill(String(max)) // run out: the placeholder's own half-open SYN is all that is left
  await expect(stage(page).getByText('TIME_WAIT')).toHaveCount(0)
})

test('TLS scenario: ClientHello is inspectable and the TCP module lists it', async ({ page }) => {
  await page.getByRole('button', { name: 'TCP & Transport' }).click()
  await scenarioButton(page, /TLS 1\.3 handshake/).click()
  for (let i = 0; i < 19; i++) await page.getByRole('button', { name: 'Step', exact: true }).click()
  await page.getByRole('button', { name: 'Packet tls-clienthello' }).focus()
  await page.keyboard.press('Enter')
  const insp = page.getByRole('region', { name: 'Packet Inspector' })
  await expect(insp.getByText('443').first()).toBeVisible()
  await expect(insp.getByText(/ClientHello/).first()).toBeVisible()
})

test('RIP scenario: tables start with one row and converge to shortest paths', async ({ page }) => {
  await page.getByRole('button', { name: 'Routing & ICMP' }).click()
  await scenarioButton(page, /RIP routing/).click()
  const r1 = page.locator('div', { has: page.getByRole('heading', { name: /RIP table · R1/ }) }).last()
  await expect(r1.getByText('10.1.0.0/24')).toBeVisible()
  await expect(r1.getByText('10.4.0.0/24')).toHaveCount(0)
  await page.getByRole('button', { name: '4x', exact: true }).click()
  await page.getByRole('button', { name: 'Play' }).click()
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible({ timeout: 30_000 })
  await expect(r1.getByText('10.4.0.0/24')).toBeVisible()
  // the R1-R3 shortcut died at tick 20: R1 now reaches R4 the long way round, via R2
  await expect(r1.getByRole('row', { name: /10\.4\.0\.0\/24 m4 → r2/ })).toBeVisible()
  await expect(stage(page).locator('line[stroke="#f87171"]')).toHaveCount(1) // the dead link is drawn red
  // regression: the fitted network must not hide under the tables overlay (the leftmost router used to)
  const tables = (await page.getByRole('heading', { name: /RIP table · R4/ }).boundingBox())!
  for (const n of ['R1', 'R2', 'R3', 'R4']) {
    const b = (await stage(page).getByText(n, { exact: true }).boundingBox())!
    expect(b.x, `${n} right of the tables`).toBeGreaterThan(tables.x + 200)
  }
})

test('web page load scenario walks through DNS, TCP, TLS and HTTP', async ({ page }) => {
  await page.getByRole('button', { name: 'DNS & ARP' }).click()
  await scenarioButton(page, /Loading a web page/).click()
  await page.getByRole('button', { name: '4x', exact: true }).click()
  await page.getByRole('button', { name: 'Play' }).click()
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible({ timeout: 30_000 })
  // with nothing selected the inspector shows the last packet: the encrypted HTTP response
  await expect(page.getByRole('region', { name: 'Packet Inspector' }).getByText(/HTTP response/)).toBeVisible()
  // the event log shows the most recent traffic, which by now is TCP
  const log = await page.getByText('Event log', { exact: false }).first().locator('xpath=..').innerText()
  expect(log).toMatch(/TCP/)
})

test('CSV export downloads packets and the event log', async ({ page }) => {
  for (const [name, file, head] of [['Packets CSV', /\.packets\.csv$/, 'id,start,end,status'], ['Event log CSV', /\.events\.csv$/, 'tick,kind,reason,packet']] as const) {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()])
    expect(dl.suggestedFilename()).toMatch(file)
    const text = (await readFile((await dl.path())!, 'utf8')).replace(/^\uFEFF/, '')
    expect(text.startsWith(head)).toBe(true)
    expect(text.trim().split('\r\n').length).toBeGreaterThan(2)
  }
})

test('TCP packets carry Seq/Ack numbers on the stage and in the inspector', async ({ page }) => {
  await page.getByRole('button', { name: 'TCP & Transport' }).click()
  await scenarioButton(page, /Full TCP session/).click()
  for (let i = 0; i < 9; i++) await page.getByRole('button', { name: 'Step', exact: true }).click() // SYN-ACK is in flight
  await expect(stage(page).getByText(/^seq 5000 ack 1001$/)).toBeVisible()
  await page.getByRole('button', { name: /^Packet s-synack/ }).focus()
  await page.keyboard.press('Enter')
  const insp = page.getByRole('region', { name: 'Packet Inspector' })
  await expect(insp.getByText('Seq', { exact: true })).toBeVisible()
  await expect(insp.getByText('5000', { exact: true })).toBeVisible()
  await expect(insp.getByText('1001', { exact: true })).toBeVisible()
})

test('Drop next packet loses a packet, shows the RTO countdown and the retransmission goes out', async ({ page }) => {
  await page.getByRole('button', { name: 'TCP & Transport' }).click()
  await scenarioButton(page, /Full TCP session/).click()
  await page.getByRole('button', { name: 'Drop next packet' }).click()
  await expect(page.getByRole('button', { name: /Clear drops \(1\)/ })).toBeVisible()
  await page.getByRole('button', { name: 'Step', exact: true }).click()
  await page.getByRole('button', { name: 'Step', exact: true }).click()
  await expect(stage(page).getByText(/^RTO 8$/)).toBeVisible() // 10-tick timer, 2 ticks gone
  for (let i = 0; i < 8; i++) await page.getByRole('button', { name: 'Step', exact: true }).click()
  await expect(stage(page).getByText(/^RTO /)).toHaveCount(0) // the timer fired at tick 10: the SYN was resent
})

test('loss rate slider is clamped to 40% and shown', async ({ page }) => {
  const slider = page.getByRole('slider', { name: 'Packet loss rate' })
  await slider.fill('40')
  await expect(slider).toHaveValue('40')
  await expect(page.locator('span.font-mono', { hasText: /^40%$/ })).toBeVisible()
  expect(await slider.getAttribute('max')).toBe('40')
})

test('abrupt reset: the state panel shows both ends going straight to CLOSED', async ({ page }) => {
  await page.getByRole('button', { name: 'TCP & Transport' }).click()
  await scenarioButton(page, /Abrupt reset/).click()
  const panel = page.getByRole('region', { name: 'TCP state machines' })
  const lit = (name: string) => panel.locator('li[aria-current="true"]').filter({ hasText: name })
  await expect(lit('SYN_SENT')).toHaveCount(1) // the SYN leaves at tick 0; the server listens
  await expect(lit('LISTEN')).toHaveCount(1)
  const slider = page.getByRole('slider', { name: 'Tick' })
  await slider.fill('23') // established, GET sent, no response yet
  await expect(lit('ESTABLISHED')).toHaveCount(2)
  await slider.fill(await slider.getAttribute('max') as string)
  await expect(lit('CLOSED')).toHaveCount(2)
  await expect(lit('FIN_WAIT_1')).toHaveCount(0)
})

test('SYN-ACK loss shows the server RTO countdown', async ({ page }) => {
  await page.getByRole('button', { name: 'TCP & Transport' }).click()
  await scenarioButton(page, /SYN-ACK lost/).click()
  await page.getByRole('slider', { name: 'Tick' }).fill('8')
  await expect(stage(page).getByText(/^RTO 8$/)).toBeVisible() // lost at tick 6, resent at 16
})

test('firewall: rules light up when they decide a packet, and a rule order mistake can be fixed by reordering', async ({ page }) => {
  await page.getByRole('button', { name: 'Firewall' }).click()
  await scenarioButton(page, /Rule order mistake/).click()
  const slider = page.getByRole('slider', { name: 'Tick' })
  await expect(page.getByText(/Never matches/)).toHaveCount(1) // the ALLOW under the broad DROP
  await expect(page.getByTestId('fw-rule-r1')).not.toHaveAttribute('data-glow', 'true')
  await slider.fill('3') // the HTTPS SYN reached the firewall at tick 2 and the broad DROP (rule 1) took it
  await expect(page.getByTestId('fw-rule-r1')).toHaveAttribute('data-glow', 'true')
  await expect(page.getByTestId('fw-rule-r2')).not.toHaveAttribute('data-glow', 'true')
  // fix the order: move the ALLOW up
  await page.getByRole('button', { name: 'Move rule up 2' }).click()
  await expect(page.getByText(/Never matches/)).toHaveCount(0)
  await slider.fill('3')
  await expect(page.getByTestId('fw-rule-r2')).toHaveAttribute('data-glow', 'true') // now the ALLOW decides the HTTPS SYN
  await slider.fill('5') // the server answers only because the firewall let the SYN through
  await expect(page.getByRole('button', { name: /^Packet web-synack/ })).toBeVisible()
})

test('firewall: a DROP rule starts a client timeout countdown, a REJECT answers at once with a RST', async ({ page }) => {
  await page.getByRole('button', { name: 'Firewall' }).click()
  await scenarioButton(page, /Default deny/).click()
  const slider = page.getByRole('slider', { name: 'Tick' })
  await slider.fill('19') // SSH SYN left at 14, reached the firewall at 16 and vanished: client timer running
  await expect(stage(page).getByText(/^RTO /)).toBeVisible()
  await scenarioButton(page, /Campus network/).click()
  await slider.fill('17') // the RST left the firewall at tick 16 and is on its way to the client
  await page.getByRole('button', { name: /^Packet ssh-syn-reject/ }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: 'Packet Inspector' }).getByText('RST, ACK')).toBeVisible()
})

test('firewall: add, change and remove a rule', async ({ page }) => {
  await page.getByRole('button', { name: 'Firewall' }).click()
  await scenarioButton(page, /Default deny/).click()
  await expect(page.getByTestId(/^fw-rule-/)).toHaveCount(1)
  await page.getByRole('button', { name: 'Add rule' }).click()
  await expect(page.getByTestId(/^fw-rule-/)).toHaveCount(2)
  await page.getByTestId('fw-rule-r2').getByLabel('Action').selectOption('REJECT')
  await expect(page.getByTestId('fw-rule-r2').getByLabel('Action')).toHaveValue('REJECT')
  await page.getByTestId('fw-rule-r2').getByLabel('Port').fill('22')
  await page.getByTestId('fw-rule-r2').getByLabel('Port').blur()
  await page.getByRole('button', { name: 'Remove rule 2' }).click()
  await expect(page.getByTestId(/^fw-rule-/)).toHaveCount(1)
})

test('DNS resolution: caches fill and their TTL counts down, the inspector shows the records', async ({ page }) => {
  await page.getByRole('button', { name: 'DNS Resolution' }).click()
  await scenarioButton(page, /Cold cache/).click()
  const client = page.getByRole('region', { name: 'Client cache (TTL left)' })
  const resolver = page.getByRole('region', { name: 'Resolver cache (TTL left)' })
  await expect(client.getByText('Nothing learned yet.')).toBeVisible()
  const slider = page.getByRole('slider', { name: 'Tick' })
  const max = Number(await slider.getAttribute('max'))
  await slider.fill(String(max)) // the answer has just reached the client
  await expect(client.getByRole('row', { name: /A example\.com 93\.184\.216\.34 60/ })).toBeVisible()
  await expect(resolver.getByRole('row', { name: /NS com a\.gtld-servers\.net/ })).toBeVisible()
  await slider.fill(String(max + 0)) // keep
  // the last packet is shown by default: the resolver's answer to the client
  const insp = page.getByRole('region', { name: 'Packet Inspector' })
  await expect(insp.getByRole('region', { name: 'DNS' }).getByText('NOERROR')).toBeVisible()
  await expect(insp.getByText('93.184.216.34').first()).toBeVisible()
})

test('DNS resolution: type a name and query it; a second query is answered from the cache', async ({ page }) => {
  await page.getByRole('button', { name: 'DNS Resolution' }).click()
  await scenarioButton(page, /NXDOMAIN/).click()
  await page.getByLabel('Domain name').fill('www.example.com')
  await page.getByRole('button', { name: 'Query' }).click()
  await expect(page.getByRole('status')).toHaveText(/Resolved through the DNS hierarchy/)
  await page.getByLabel('Domain name').fill('not a name')
  await page.getByRole('button', { name: 'Query' }).click()
  await expect(page.getByRole('status')).toHaveText(/not a valid domain name/)
  await page.getByLabel('Domain name').fill('host.invalid')
  await page.getByRole('button', { name: 'Query' }).click()
  await expect(page.getByRole('status')).toHaveText(/NXDOMAIN/)
})

test('TLS: encrypted data is masked until decrypted with the session key, and the tunnel appears after the handshake', async ({ page }) => {
  await page.getByRole('button', { name: 'TCP & Transport' }).click()
  await scenarioButton(page, /TLS 1\.3 handshake/).click()
  const slider = page.getByRole('slider', { name: 'Tick' })
  await expect(page.getByTestId('tls-tunnel-secure')).toHaveCount(0)
  await slider.fill(String(Number(await slider.getAttribute('max'))))
  await expect(page.getByTestId('tls-tunnel-secure').first()).toBeVisible()
  // the last packet (HTTP response) is selected by default: its body is ciphertext
  const insp = page.getByRole('region', { name: 'Packet Inspector' })
  await expect(insp.getByTestId('tls-body')).toContainText('Encrypted Payload (AES-256-GCM)')
  await expect(insp.getByText('HTTP/1.1 200 OK')).toHaveCount(0)
  await insp.getByRole('button', { name: 'Decrypt with session key' }).click()
  await expect(insp.getByTestId('tls-body')).toContainText('HTTP/1.1 200 OK')
  await insp.getByRole('button', { name: 'Hide plaintext' }).click()
  await expect(insp.getByTestId('tls-body')).toContainText('Encrypted Payload')
})

test('TLS: an expired certificate ends in a fatal alert and a red tunnel', async ({ page }) => {
  await page.getByRole('button', { name: 'TCP & Transport' }).click()
  await scenarioButton(page, /Expired certificate/).click()
  await page.getByRole('slider', { name: 'Tick' }).fill('999')
  await expect(page.getByTestId('tls-tunnel-failed').first()).toBeVisible()
  await expect(page.getByTestId('tls-tunnel-secure')).toHaveCount(0)
})

test('TLS: man in the middle is refused because the forged certificate is not trusted', async ({ page }) => {
  await page.getByRole('button', { name: 'TCP & Transport' }).click()
  await scenarioButton(page, /Man in the middle/).click()
  await expect(stage(page).getByText('Mallory')).toBeVisible()
  await page.getByRole('slider', { name: 'Tick' }).fill('26') // the forged ServerHello is on its way
  await page.getByRole('button', { name: /^Packet tls-mitm-serverhello/ }).focus()
  await page.keyboard.press('Enter')
  const insp = page.getByRole('region', { name: 'TLS record' })
  await expect(insp.getByText('evil.example.net')).toBeVisible()
  await expect(insp.getByText('Mallory CA (not trusted)')).toBeVisible()
  await expect(insp.getByText('unknown_ca')).toBeVisible()
})

test('split view: loss hurts TCP in time and UDP in data', async ({ page }) => {
  await page.getByRole('button', { name: 'TCP vs UDP', exact: true }).click()
  const m = page.getByTestId('split-metrics')
  const slider = page.getByRole('slider', { name: 'Tick' })
  await slider.fill(String(Number(await slider.getAttribute('max'))))
  await expect(m.getByRole('row', { name: /Delivered 20\/20 \(100%\) 20\/20 \(100%\)/ })).toBeVisible()
  await expect(m.getByRole('row', { name: /Lost in the network 0 0/ })).toBeVisible()
  // 30% loss
  const loss = page.getByRole('slider', { name: 'Packet loss rate' })
  await loss.fill('30')
  await expect(page.getByText('30%').first()).toBeVisible()
  await slider.fill(String(Number(await slider.getAttribute('max'))))
  await expect(m.getByRole('row', { name: /Delivered 20\/20 \(100%\)/ })).toBeVisible() // TCP column is complete
  await expect(m.getByRole('row', { name: /Retransmissions [1-9]\d* none/ })).toBeVisible()
  await expect(m.getByRole('row', { name: /Lost in the network 0 [1-9]/ }).or(m.getByRole('row', { name: /Lost in the network [1-9]\d* [1-9]/ }))).toBeVisible()
})

test('copy link reopens module, scenario, loss rate and edited firewall rules', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.getByRole('button', { name: 'Firewall' }).click()
  await scenarioButton(page, /Campus network/).click()
  await page.getByRole('button', { name: 'Remove rule 1' }).click() // drop the "allow HTTPS" rule
  const loss = page.getByRole('slider', { name: 'Packet loss rate' })
  await loss.fill('10')
  await page.getByRole('button', { name: 'Copy link' }).click()
  await expect(page.getByRole('status').filter({ hasText: /Link copied/ })).toBeVisible()
  const url = await page.evaluate(() => navigator.clipboard.readText())
  expect(url).toContain('#m=firewall&s=fw-campus')
  const other = await context.newPage()
  await other.goto(url)
  await expect(other.getByRole('button', { name: /Campus network/ })).toBeVisible()
  await expect(other.getByTestId(/^fw-rule-/)).toHaveCount(2) // 3 rules minus the removed one
  await expect(other.getByText('10%').first()).toBeVisible()
  // a nonsense hash starts normally instead of breaking
  await other.goto('/#m=bogus&s=nothing&fw=%%%')
  await expect(other.getByRole('button', { name: 'Network Overview' })).toBeVisible()
})
