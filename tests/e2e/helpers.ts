import { expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import type { GameEvent, GameView, GameUpdatePayload } from '@monopoly/protocol';

/* -------------------------------------------------------------------------- */
/*                                  Tipi base                                 */
/* -------------------------------------------------------------------------- */

export interface PlayerDiagnostics {
  label: string;
  consoleErrors: string[];
  pageErrors: string[];
}

export interface SocketPacket {
  event: string;
  data: unknown;
}

export interface ReceivedFrame {
  index: number;
  raw: string;
  packets: SocketPacket[];
  at: number;
}

export interface SocketLog {
  label: string;
  wsCount: number;
  frames: ReceivedFrame[];
  packets: SocketPacket[];
  gameUpdates: GameUpdatePayload[];
  roomUpdates: Array<Record<string, any>>;
}

export interface PlayerSession {
  name: string;
  page: Page;
  context: BrowserContext;
  diagnostics: PlayerDiagnostics;
  socket: SocketLog;
  close: () => Promise<void>;
}

export interface OpenPlayerOptions {
  viewport?: { width: number; height: number };
  /** Pattern di errori console considerati attesi (es. 503 su /account senza DB). */
  ignoreConsole?: RegExp[];
}

// Filtra SOLO rumore GL/WebGL/SwiftShader. /favicon.ico non deve più comparire.
const DEFAULT_IGNORED_CONSOLE: RegExp[] = [
  /SwiftShader/i,
  /GL Driver Message/i,
  /GPU stall due to ReadPixels/i,
  /WebGL/i,
];

/* -------------------------------------------------------------------------- */
/*                              Diagnostica browser                           */
/* -------------------------------------------------------------------------- */

export function attachDiagnostics(
  page: Page,
  label: string,
  opts: { ignoreConsole?: RegExp[] } = {},
): PlayerDiagnostics {
  const diag: PlayerDiagnostics = { label, consoleErrors: [], pageErrors: [] };
  const ignored = [...DEFAULT_IGNORED_CONSOLE, ...(opts.ignoreConsole ?? [])];
  page.on('pageerror', (error) => {
    diag.pageErrors.push(`[${label}] pageerror: ${error.message}`);
  });
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    const url = message.location()?.url ?? '';
    if (ignored.some((re) => re.test(text) || (url !== '' && re.test(url)))) return;
    diag.consoleErrors.push(`[${label}] console.error: ${text}${url ? ` @ ${url}` : ''}`);
  });
  return diag;
}

export function expectNoErrors(...diags: Array<PlayerDiagnostics | PlayerDiagnostics[] | undefined>): void {
  const flat = diags.flatMap((d) => (Array.isArray(d) ? d : d ? [d] : []));
  for (const diag of flat) {
    expect(diag.pageErrors, `errori pagina per ${diag.label}`).toEqual([]);
    expect(diag.consoleErrors, `errori console per ${diag.label}`).toEqual([]);
  }
}

/* -------------------------------------------------------------------------- */
/*                         Cattura frame Socket.IO (WS)                       */
/* -------------------------------------------------------------------------- */

/** Estrae i pacchetti Socket.IO EVENT (prefisso "42") da un frame Engine.IO. */
export function parseSocketFrame(raw: string): SocketPacket[] {
  const packets: SocketPacket[] = [];
  for (const part of raw.split('\x1e')) {
    if (!part.startsWith('42')) continue;
    const bracket = part.indexOf('[');
    if (bracket < 0) continue;
    try {
      const parsed = JSON.parse(part.slice(bracket));
      if (Array.isArray(parsed) && typeof parsed[0] === 'string') {
        packets.push({ event: parsed[0], data: parsed[1] });
      }
    } catch {
      // frame non JSON (es. handshake/ack): ignorato
    }
  }
  return packets;
}

export function attachSocketLog(page: Page, label: string): SocketLog {
  const log: SocketLog = {
    label,
    wsCount: 0,
    frames: [],
    packets: [],
    gameUpdates: [],
    roomUpdates: [],
  };
  page.on('websocket', (ws) => {
    log.wsCount += 1;
    ws.on('framereceived', (frame) => {
      const raw =
        typeof frame.payload === 'string'
          ? frame.payload
          : Buffer.from(frame.payload as Buffer).toString('utf8');
      const packets = parseSocketFrame(raw);
      const record: ReceivedFrame = { index: log.frames.length, raw, packets, at: Date.now() };
      log.frames.push(record);
      for (const packet of packets) {
        log.packets.push(packet);
        if (packet.event === 'game:update') {
          log.gameUpdates.push(packet.data as GameUpdatePayload);
        } else if (packet.event === 'room:update') {
          log.roomUpdates.push(packet.data as Record<string, any>);
        }
      }
    });
  });
  return log;
}

export function allGameEvents(logs: SocketLog[]): GameEvent[] {
  return logs.flatMap((log) => log.gameUpdates.flatMap((update) => update.events));
}

/** Eventi deduplicati per seq (gli snapshot di riconnessione ripetono gli ultimi eventi). */
export function uniqueEvents(logs: SocketLog[]): GameEvent[] {
  const seen = new Map<number, GameEvent>();
  for (const event of allGameEvents(logs)) {
    if (!seen.has(event.seq)) seen.set(event.seq, event);
  }
  return [...seen.values()].sort((a, b) => a.seq - b.seq);
}

export function eventsOfType<T extends GameEvent['type']>(
  logs: SocketLog[],
  type: T,
): Array<Extract<GameEvent, { type: T }>> {
  return uniqueEvents(logs).filter((e): e is Extract<GameEvent, { type: T }> => e.type === type);
}

export function gameUpdateFrameOf(log: SocketLog, predicate: (payload: GameUpdatePayload) => boolean): ReceivedFrame | undefined {
  return log.frames.find((frame) =>
    frame.packets.some(
      (p) => p.event === 'game:update' && predicate(p.data as GameUpdatePayload),
    ),
  );
}

export function frameContainsRevealedFor(frame: ReceivedFrame, cardId: string): boolean {
  return frame.packets.some((p) => {
    if (p.event !== 'game:update') return false;
    const payload = p.data as GameUpdatePayload;
    return payload.events.some((e) => e.type === 'CardRevealed' && e.cardId === cardId);
  });
}

export function frameContainsResolvedFor(frame: ReceivedFrame, cardId: string): boolean {
  return frame.packets.some((p) => {
    if (p.event !== 'game:update') return false;
    const payload = p.data as GameUpdatePayload;
    return payload.events.some((e) => e.type === 'CardResolved' && e.cardId === cardId);
  });
}

export function frameRawHasCard(raw: string, cardId: string, text: string): boolean {
  if (raw.includes(cardId)) return true;
  if (raw.includes(text)) return true;
  const escaped = JSON.stringify(text).slice(1, -1);
  return raw.includes(escaped);
}

/** Ultimo game:update tra più log (preferendo la vista con contenuto carta se a pari seq). */
export function latestGameUpdate(
  logs: SocketLog[],
): { payload: GameUpdatePayload; log: SocketLog } | null {
  let best: { payload: GameUpdatePayload; log: SocketLog } | null = null;
  for (const log of logs) {
    const payload = log.gameUpdates.at(-1);
    if (!payload) continue;
    if (!best) {
      best = { payload, log };
      continue;
    }
    const seqDiff = payload.game.seq - best.payload.game.seq;
    if (seqDiff > 0) {
      best = { payload, log };
    } else if (seqDiff === 0) {
      const hasText = Boolean(payload.game.pendingCard?.text);
      const bestHasText = Boolean(best.payload.game.pendingCard?.text);
      if (hasText && !bestHasText) best = { payload, log };
    }
  }
  return best;
}

export function latestGame(logs: SocketLog[]): GameView | null {
  return latestGameUpdate(logs)?.payload.game ?? null;
}

export function updateCounts(logs: SocketLog[]): number[] {
  return logs.map((log) => log.gameUpdates.length);
}

export async function waitForNextGameUpdates(
  logs: SocketLog[],
  before: number[],
  timeout = 20_000,
): Promise<void> {
  await expect
    .poll(() => logs.every((log, i) => log.gameUpdates.length > before[i]!), {
      timeout,
      intervals: [25, 50, 100, 150, 250],
      message: 'atteso un nuovo game:update su tutti i socket',
    })
    .toBe(true);
}

export async function waitForGame(
  logs: SocketLog[],
  predicate: (game: GameView, payload: GameUpdatePayload) => boolean,
  opts: { timeout?: number; message?: string } = {},
): Promise<GameUpdatePayload> {
  let found: GameUpdatePayload | null = null;
  await expect
    .poll(
      () => {
        const latest = latestGameUpdate(logs);
        if (latest && predicate(latest.payload.game, latest.payload)) {
          found = latest.payload;
          return true;
        }
        return false;
      },
      {
        timeout: opts.timeout ?? 30_000,
        intervals: [50, 100, 150, 250, 500],
        message: opts.message ?? 'condizione sul game:update non soddisfatta',
      },
    )
    .toBe(true);
  if (!found) throw new Error('waitForGame: payload non trovato');
  return found;
}

export async function waitForUpdateOnLog(
  log: SocketLog,
  beforeCount: number,
  predicate: (payload: GameUpdatePayload) => boolean,
  timeout = 25_000,
): Promise<GameUpdatePayload> {
  let found: GameUpdatePayload | null = null;
  await expect
    .poll(
      () => {
        for (let i = beforeCount; i < log.gameUpdates.length; i++) {
          const payload = log.gameUpdates[i]!;
          if (predicate(payload)) {
            found = payload;
            return true;
          }
        }
        return false;
      },
      { timeout, intervals: [50, 100, 200, 300] },
    )
    .toBe(true);
  if (!found) throw new Error('waitForUpdateOnLog: payload non trovato');
  return found;
}

/* -------------------------------------------------------------------------- */
/*                              Sessioni browser                              */
/* -------------------------------------------------------------------------- */

export async function openPlayer(
  browser: Browser,
  name: string,
  opts: OpenPlayerOptions = {},
): Promise<PlayerSession> {
  const context = await browser.newContext({
    viewport: opts.viewport ?? { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const diagnostics = attachDiagnostics(page, name, { ignoreConsole: opts.ignoreConsole });
  const socket = attachSocketLog(page, name);
  return {
    name,
    page,
    context,
    diagnostics,
    socket,
    close: async () => {
      await context.close().catch(() => undefined);
    },
  };
}

/* -------------------------------------------------------------------------- */
/*                             Navigazione e stanza                           */
/* -------------------------------------------------------------------------- */

export async function gotoHome(player: PlayerSession): Promise<void> {
  await player.page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(player.page.locator('#create-name')).toBeVisible();
  await expect(player.page.locator('#home-title')).toContainText('Il gioco che prende vita');
}

export interface CreateRoomOptions {
  theme?: 'classic' | 'cc';
  startingCash?: number;
  auction?: boolean;
  buildWithoutMonopoly?: boolean;
}

const ROOM_CREATE_LIMIT = 5; // ROOM_CREATES_PER_MINUTE lato server, per IP
const ROOM_CREATE_WINDOW_MS = 61_000;
const PACING_FILE = path.resolve('test-results', '.room-create-timestamps.json');

/**
 * Il server limita a 5 creazioni stanza / minuto per IP: la suite crea più stanze
 * dallo stesso localhost, quindi cadenza le creazioni registrando i timestamp in
 * un file dentro `test-results` (pulito a ogni esecuzione di Playwright).
 */
async function paceRoomCreation(): Promise<void> {
  fs.mkdirSync(path.dirname(PACING_FILE), { recursive: true });
  let stamps: number[] = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(PACING_FILE, 'utf8'));
    if (Array.isArray(parsed)) stamps = parsed.filter((n): n is number => typeof n === 'number');
  } catch {
    stamps = [];
  }
  for (;;) {
    const now = Date.now();
    stamps = stamps.filter((t) => now - t < ROOM_CREATE_WINDOW_MS).sort((a, b) => a - b);
    if (stamps.length < ROOM_CREATE_LIMIT) break;
    const waitUntil = stamps[stamps.length - ROOM_CREATE_LIMIT]! + ROOM_CREATE_WINDOW_MS;
    const waitMs = waitUntil - now;
    if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs + 150));
  }
  stamps.push(Date.now());
  fs.writeFileSync(PACING_FILE, JSON.stringify(stamps));
}

async function ensureAdvancedOpen(page: Page): Promise<void> {
  const details = page.locator('details.adv');
  const isOpen = await details.evaluate((el) => (el as HTMLDetailsElement).open).catch(() => false);
  if (!isOpen) {
    await details.locator('summary.adv__summary').click();
  }
  await expect(details).toHaveAttribute('open', '');
}

/** Nella lobby host le opzioni regole (asta, costruzione senza monopolio…) sono in `details.lobby-adv`. */
export async function ensureLobbyAdvancedOpen(page: Page): Promise<void> {
  const details = page.locator('details.lobby-adv');
  await expect(details).toBeVisible();
  const isOpen = await details.evaluate((el) => (el as HTMLDetailsElement).open);
  if (!isOpen) {
    await details.locator('summary.adv__summary').click();
  }
  await expect(details).toHaveAttribute('open', '');
}

export async function createRoomAsHost(
  host: PlayerSession,
  opts: CreateRoomOptions = {},
): Promise<string> {
  const page = host.page;
  await paceRoomCreation();
  await gotoHome(host);
  await page.locator('#create-name').fill(host.name);

  if (opts.theme === 'cc') {
    await page.locator('label.theme-option--cc').click();
    await expect(page.locator('label.theme-option--cc input[type="radio"]')).toBeChecked();
  }
  if (opts.startingCash !== undefined) {
    await ensureAdvancedOpen(page);
    await page.locator('#create-cash').selectOption(String(opts.startingCash));
  }
  if (opts.auction === false) {
    const auctionSwitch = page.locator('#create-auction');
    if (!(await auctionSwitch.isVisible().catch(() => false))) {
      await ensureAdvancedOpen(page);
    }
    await expect(auctionSwitch).toBeVisible();
    if ((await auctionSwitch.getAttribute('aria-checked')) === 'true') {
      await auctionSwitch.click();
    }
    await expect(auctionSwitch).toHaveAttribute('aria-checked', 'false');
  }
  if (opts.buildWithoutMonopoly !== undefined) {
    const buildSwitch = page.locator('#create-build-without-monopoly');
    if (!(await buildSwitch.isVisible().catch(() => false))) {
      await ensureAdvancedOpen(page);
    }
    await expect(buildSwitch).toBeVisible();
    const wanted = opts.buildWithoutMonopoly ? 'true' : 'false';
    if ((await buildSwitch.getAttribute('aria-checked')) !== wanted) {
      await buildSwitch.click();
    }
    await expect(buildSwitch).toHaveAttribute('aria-checked', wanted);
  }

  await page.getByRole('button', { name: 'Crea stanza' }).click();
  await page.waitForURL(/\/r\/[A-Z0-9]{6}$/, { timeout: 30_000 });
  const code = page.url().split('/r/')[1]!;
  expect(code, 'codice stanza di 6 caratteri').toMatch(/^[A-Z0-9]{6}$/);
  await expect(page.locator('.lobby-code')).toHaveText(code);
  await expect(page.locator('.lobby-players li')).toHaveCount(1);
  return code;
}

export interface JoinOptions {
  tokenName?: string;
}

export async function joinRoomViaInvite(
  guest: PlayerSession,
  code: string,
  opts: JoinOptions = {},
): Promise<void> {
  const page = guest.page;
  await page.goto(`/r/${code}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#lobby-join-name')).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`Entra nella stanza ${code}`) })).toBeVisible();
  await page.locator('#lobby-join-name').fill(guest.name);
  if (opts.tokenName) {
    const picker = page.locator('.lobby-entry .token-picker');
    await picker.locator('label.token-option', { hasText: opts.tokenName }).click();
  }
  await page.getByRole('button', { name: new RegExp(`Entra nella stanza ${code}`) }).click();
  await expect(page.locator('.lobby-code')).toHaveText(code);
  await expect(page.locator('.lobby-players')).toContainText(guest.name);
  await expect(page.locator('#lobby-join-name')).toHaveCount(0);
}

export async function joinRoomFromHome(
  guest: PlayerSession,
  code: string,
): Promise<void> {
  const page = guest.page;
  await expect(page.locator('#join-code')).toBeVisible();
  await page.locator('#join-code').fill(code);
  await page.locator('#join-name').fill(guest.name);
  await page.locator('form').filter({ has: page.locator('#join-code') }).getByRole('button', { name: 'Entra', exact: true }).click();
  await page.waitForURL(new RegExp(`/r/${code}$`), { timeout: 30_000 });
  await expect(page.locator('.lobby-code')).toHaveText(code);
  await expect(page.locator('.lobby-players')).toContainText(guest.name);
}

export async function expectLobbyPlayers(
  page: Page,
  names: string[],
): Promise<void> {
  await expect(page.locator('.lobby-players li')).toHaveCount(names.length);
  for (const name of names) {
    await expect(page.locator('.lobby-players')).toContainText(name);
  }
}

export async function startGameFromLobby(
  host: PlayerSession,
  guests: PlayerSession[],
  totalPlayers = 1 + guests.length,
): Promise<void> {
  const all = [host, ...guests];
  const startBtn = host.page.getByRole('button', { name: 'Avvia partita' });
  await expect(startBtn).toBeEnabled();
  const hostUpdatesBefore = host.socket.gameUpdates.length;
  await startBtn.click();

  await waitForUpdateOnLog(
    host.socket,
    hostUpdatesBefore,
    (p) => p.reset === true && p.events.some((e) => e.type === 'GameStarted'),
    30_000,
  );

  for (const player of all) {
    await expect(player.page.locator('.ui-hud')).toBeVisible({ timeout: 30_000 });
    await expect(player.page.locator('.hud-strip .hud-player')).toHaveCount(totalPlayers);
    await expect(player.page.locator('.app-stage canvas').first()).toBeVisible({ timeout: 30_000 });
    await expect(player.page.locator('.hud-room__code')).toBeVisible();
    await expect(player.page.locator('.hud-actions .hud-action')).toHaveCount(4);
    await waitForGame(
      [player.socket],
      (g, p) => p.reset === true && g.phase !== undefined && g.players.length === totalPlayers,
      { timeout: 30_000, message: `snapshot iniziale mancante per ${player.name}` },
    );
  }
  const snapshot = await waitForGame([host.socket], (g) => g.seq >= 2);
  for (const player of all) {
    await expectHudToMatch(player.page, snapshot.game);
  }
}

/* -------------------------------------------------------------------------- */
/*                            Lettura stato dalla DOM                         */
/* -------------------------------------------------------------------------- */

export function parseMoney(text: string): number {
  const match = text.replace(/\u00a0/g, ' ').match(/-?[\d.]+/);
  if (!match) throw new Error(`Importo non trovato in "${text}"`);
  return Number(match[0].replace(/\./g, ''));
}

export interface HudPlayerSnapshot {
  name: string;
  cash: number;
  active: boolean;
  me: boolean;
  offline: boolean;
  inJail: boolean;
}

export async function readHudPlayers(page: Page): Promise<HudPlayerSnapshot[]> {
  // La striscia compatta `.hud-strip` è sempre presente nel DOM (nascosta via CSS su desktop,
  // dove è visibile il rail verticale) e contiene nome/saldi/stato di ogni giocatore.
  const raw = await page.locator('.hud-strip .hud-player').evaluateAll((els) =>
    els.map((el) => ({
      name: el.querySelector('.hud-player__name')?.textContent?.trim() ?? '',
      cashText: el.querySelector('.hud-player__cash')?.textContent?.trim() ?? '',
      active: el.getAttribute('data-active') === 'true',
      me: el.classList.contains('is-me'),
      offline: el.classList.contains('is-offline') || Boolean(el.querySelector('.hud-strip-offline')),
      inJail: Boolean(el.querySelector('.hud-flag--jail')),
    })),
  );
  return raw.map((item) => ({
    name: item.name,
    cash: parseMoney(item.cashText),
    active: item.active,
    me: item.me,
    offline: item.offline,
    inJail: item.inJail,
  }));
}

export function expectedHudFromGame(game: GameView): Array<{ name: string; cash: number; active: boolean; inJail: boolean }> {
  return game.players.map((p) => ({
    name: p.name,
    cash: p.cash,
    active: p.id === game.activePlayerId && !p.bankrupt,
    inJail: p.inJail && !p.bankrupt,
  }));
}

export async function expectHudToMatch(page: Page, game: GameView, timeout = 15_000): Promise<void> {
  await expect
    .poll(
      async () => {
        const dom = await readHudPlayers(page);
        return dom.map(({ name, cash, active, inJail }) => ({ name, cash, active, inJail }));
      },
      { timeout, intervals: [100, 200, 300, 500] },
    )
    .toEqual(expectedHudFromGame(game));
}

export async function activePlayerNameOnHud(page: Page): Promise<string> {
  return (await page.locator('.hud-player[data-active="true"] .hud-player__name').first().innerText()).trim();
}

export function playerIdByName(game: GameView, name: string): string {
  const player = game.players.find((p) => p.name === name);
  if (!player) throw new Error(`Giocatore ${name} non trovato nella partita`);
  return player.id;
}

export async function waitForUiSettled(page: Page, timeout = 10_000): Promise<void> {
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('.ui-hud')).toBeVisible({ timeout });
}

/* -------------------------------------------------------------------------- */
/*                         Helper HUD "Solo carte" (Fase 2)                   */
/* -------------------------------------------------------------------------- */

/** Testo visibile dell'HUD (barre e feedback), esclusi i blocchi sr-only. */
export async function visibleHudText(page: Page): Promise<string> {
  const text = await page.evaluate(() => {
    const parts = Array.from(
      document.querySelectorAll('.ui-hud > .hud-top, .ui-hud > .hud-dock-wrap, .ui-hud > .hud-feedback'),
    );
    return parts.map((el) => (el as HTMLElement).innerText || '').join(' ');
  });
  return text.replace(/\s+/g, ' ').trim();
}

/** Testo delle live region sr-only dell'HUD (annunci accessibili). */
export async function srOnlyHudText(page: Page): Promise<string> {
  const text = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.ui-hud > .sr-only'))
      .map((el) => el.textContent || '')
      .join(' '),
  );
  return text.replace(/\s+/g, ' ').trim();
}

export async function isDockBusy(page: Page): Promise<boolean> {
  return (await visibleHudText(page)).includes('Azione in corso');
}

/** Attende che la regia abbia finito le animazioni (dock non più in "Azione in corso…"). */
export async function waitForPresentationIdle(page: Page, timeout = 25_000): Promise<void> {
  await expect
    .poll(
      async () => {
        const hud = page.locator('.ui-hud');
        if (!(await hud.isVisible().catch(() => false))) return true; // gallery/menu/lobby
        const text = await visibleHudText(page);
        return !text.includes('Azione in corso');
      },
      { timeout, intervals: [80, 120, 200, 300], message: 'presentazione ancora in corso' },
    )
    .toBe(true);
}

export function topActionButton(page: Page, name: string | RegExp): Locator {
  return page.locator('.hud-actions').getByRole('button', { name });
}

export async function openGallery(page: Page): Promise<void> {
  await topActionButton(page, 'Le mie proprietà').click();
  await expect(page.locator('.gallery-screen')).toBeVisible();
}

export async function closeGallery(page: Page): Promise<void> {
  await page.locator('.gallery-screen').getByRole('button', { name: 'Torna al gioco', exact: true }).click();
  await expect(page.locator('.gallery-screen')).toHaveCount(0);
  await expect(page.locator('.ui-hud')).toBeVisible();
}

export async function openMenu(page: Page): Promise<void> {
  await topActionButton(page, 'Menu').click();
  await expect(page.locator('.menu-screen')).toBeVisible();
}

export async function closeMenu(page: Page): Promise<void> {
  await page.locator('.menu-screen').getByRole('button', { name: 'Torna al gioco', exact: true }).first().click();
  await expect(page.locator('.menu-screen')).toHaveCount(0);
  await expect(page.locator('.ui-hud')).toBeVisible();
}

export async function openTrade(page: Page): Promise<void> {
  await topActionButton(page, /^Scambia/).click();
  await expect(page.locator('.trade-bar')).toBeVisible();
}

/** Nomi/costruzioni delle proprietà classiche (indici del tabellone). */
export const CLASSIC_STREET_GROUPS: number[][] = [
  [1, 3],
  [6, 8, 9],
  [11, 13, 14],
  [16, 18, 19],
  [21, 23, 24],
  [26, 27, 29],
  [31, 32, 34],
  [37, 39],
];

export const CLASSIC_PROPERTIES: Record<number, { name: string; kind: 'street' | 'station' | 'utility'; group?: number[]; houseCost?: number }> = {
  1: { name: 'Vicolo Corto', kind: 'street', group: [1, 3], houseCost: 50 },
  3: { name: 'Vicolo Stretto', kind: 'street', group: [1, 3], houseCost: 50 },
  5: { name: 'Stazione Sud', kind: 'station' },
  6: { name: 'Bastioni Gran Sasso', kind: 'street', group: [6, 8, 9], houseCost: 50 },
  8: { name: 'Viale Monterosa', kind: 'street', group: [6, 8, 9], houseCost: 50 },
  9: { name: 'Viale Vesuvio', kind: 'street', group: [6, 8, 9], houseCost: 50 },
  11: { name: 'Via Accademia', kind: 'street', group: [11, 13, 14], houseCost: 100 },
  12: { name: 'Società Elettrica', kind: 'utility' },
  13: { name: 'Corso Ateneo', kind: 'street', group: [11, 13, 14], houseCost: 100 },
  14: { name: 'Piazza Università', kind: 'street', group: [11, 13, 14], houseCost: 100 },
  15: { name: 'Stazione Ovest', kind: 'station' },
  16: { name: 'Via Verdi', kind: 'street', group: [16, 18, 19], houseCost: 100 },
  18: { name: 'Corso Raffaello', kind: 'street', group: [16, 18, 19], houseCost: 100 },
  19: { name: 'Piazza Dante', kind: 'street', group: [16, 18, 19], houseCost: 100 },
  21: { name: 'Via Marco Polo', kind: 'street', group: [21, 23, 24], houseCost: 150 },
  23: { name: 'Corso Magellano', kind: 'street', group: [21, 23, 24], houseCost: 150 },
  24: { name: 'Largo Colombo', kind: 'street', group: [21, 23, 24], houseCost: 150 },
  25: { name: 'Stazione Nord', kind: 'station' },
  26: { name: 'Viale Costantino', kind: 'street', group: [26, 27, 29], houseCost: 150 },
  27: { name: 'Viale Traiano', kind: 'street', group: [26, 27, 29], houseCost: 150 },
  28: { name: 'Società Acqua Potabile', kind: 'utility' },
  29: { name: 'Piazza Giulio Cesare', kind: 'street', group: [26, 27, 29], houseCost: 150 },
  31: { name: 'Via Roma', kind: 'street', group: [31, 32, 34], houseCost: 200 },
  32: { name: 'Corso Impero', kind: 'street', group: [31, 32, 34], houseCost: 200 },
  34: { name: 'Largo Augusto', kind: 'street', group: [31, 32, 34], houseCost: 200 },
  35: { name: 'Stazione Est', kind: 'station' },
  37: { name: 'Viale dei Giardini', kind: 'street', group: [37, 39], houseCost: 200 },
  39: { name: 'Parco della Vittoria', kind: 'street', group: [37, 39], houseCost: 200 },
};

/** Prima strada posseduta dal giocatore il cui gruppo non è completo. */
export function findIncompleteStreetFor(
  game: GameView,
  playerId: string,
): { spaceIndex: number; name: string; group: number[]; houseCost: number } | null {
  for (const [key, info] of Object.entries(CLASSIC_PROPERTIES)) {
    if (info.kind !== 'street' || !info.group) continue;
    const index = Number(key);
    if (game.properties[index]?.owner !== playerId) continue;
    const complete = info.group.every((idx) => game.properties[idx]?.owner === playerId);
    if (!complete) {
      return { spaceIndex: index, name: info.name, group: info.group, houseCost: info.houseCost ?? 0 };
    }
  }
  return null;
}

export function ownedPropertyIndices(game: GameView, playerId: string): number[] {
  return Object.entries(game.properties ?? {})
    .filter(([, prop]) => prop.owner === playerId)
    .map(([key]) => Number(key))
    .sort((a, b) => a - b);
}

/* -------------------------------------------------------------------------- */
/*                        Bot UI per giocare una partita                       */
/* -------------------------------------------------------------------------- */

export interface BotStats {
  botActions: number;
  botRolls: number;
  botBuys: number;
  botDeclines: number;
  botAuctionBids: number;
  botAuctionPasses: number;
  botCardResolves: number;
  botEndTurns: number;
  botDebtPayments: number;
  botBankruptcies: number;
  eventsTotal: number;
  rolls: number;
  directBuys: number;
  purchases: number;
  cardDrawn: number;
  cardRevealed: number;
  cardsResolved: number;
  auctionStarted: number;
  auctionBids: number;
  auctionPasses: number;
  auctionsEnded: number;
  turnStarted: number;
  turnEnded: number;
  debtStarted: number;
  gameOver: boolean;
  gameEnded: boolean;
  turnNumber: number;
  phase: string;
  activePlayerId: string | null;
}

export interface PurchaseInfo {
  propertyName: string;
  price: number;
  buyer: PlayerSession;
  buyerCash: number;
  canAfford: boolean;
  stats: BotStats;
  game: GameView;
}

export interface CardPendingInfo {
  puller: PlayerSession;
  others: PlayerSession[];
  payload: GameUpdatePayload;
  game: GameView;
}

export interface BotOptions {
  maxActions?: number;
  maxIdleMs?: number;
  onPurchase?: (info: PurchaseInfo) => 'buy' | 'decline';
  onCardPending?: (info: CardPendingInfo) => Promise<void> | void;
  stopWhen?: (ctx: { game: GameView | null; stats: BotStats; logs: SocketLog[] }) => boolean;
  log?: (message: string) => void;
  actionTimeout?: number;
}

export function createBotStats(): BotStats {
  return {
    botActions: 0,
    botRolls: 0,
    botBuys: 0,
    botDeclines: 0,
    botAuctionBids: 0,
    botAuctionPasses: 0,
    botCardResolves: 0,
    botEndTurns: 0,
    botDebtPayments: 0,
    botBankruptcies: 0,
    eventsTotal: 0,
    rolls: 0,
    directBuys: 0,
    purchases: 0,
    cardDrawn: 0,
    cardRevealed: 0,
    cardsResolved: 0,
    auctionStarted: 0,
    auctionBids: 0,
    auctionPasses: 0,
    auctionsEnded: 0,
    turnStarted: 0,
    turnEnded: 0,
    debtStarted: 0,
    gameOver: false,
    gameEnded: false,
    turnNumber: 0,
    phase: '',
    activePlayerId: null,
  };
}

function refreshBotStats(stats: BotStats, logs: SocketLog[]): void {
  const events = uniqueEvents(logs);
  const count = (type: GameEvent['type']) => events.filter((e) => e.type === type).length;
  stats.eventsTotal = events.length;
  stats.rolls = count('DiceRolled');
  stats.cardDrawn = count('CardDrawn');
  stats.cardRevealed = count('CardRevealed');
  stats.cardsResolved = count('CardResolved');
  stats.auctionStarted = count('AuctionStarted');
  stats.auctionBids = count('BidPlaced');
  stats.auctionPasses = count('BidPassed');
  stats.auctionsEnded = count('AuctionEnded');
  stats.purchases = count('PropertyBought');
  stats.directBuys = events.filter(
    (e) => e.type === 'PropertyBought' && e.viaAuction === false,
  ).length;
  stats.turnStarted = count('TurnStarted');
  stats.turnEnded = count('TurnEnded');
  stats.debtStarted = count('DebtStarted');
  stats.gameEnded = count('GameEnded') > 0;
  stats.gameOver = count('GameEnded') > 0;
  const latest = latestGame(logs);
  if (latest) {
    stats.turnNumber = latest.turnNumber;
    stats.phase = latest.phase;
    stats.activePlayerId = latest.activePlayerId;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function isLocatorVisible(locator: Locator): Promise<boolean> {
  try {
    return await locator.first().isVisible();
  } catch {
    return false;
  }
}

export async function clickAndAwaitGameUpdate(
  page: Page,
  target: Locator,
  logs: SocketLog[],
  timeout = 20_000,
): Promise<void> {
  const before = updateCounts(logs);
  await expect(target).toBeVisible({ timeout: 10_000 });
  await expect(target).toBeEnabled({ timeout: 10_000 });
  await target.click();
  await waitForNextGameUpdates(logs, before, timeout);
  // Lascia a React il tempo di applicare lo stato (di norma è già sincrono col frame WS).
  await sleep(40);
}

/**
 * Bot che gioca esclusivamente tramite la UI "Solo carte" (barra comandi in basso,
 * nessun modale) e usa i frame WebSocket solo per osservare lo stato e sincronizzare le attese.
 */
export async function playGameWithBot(
  players: PlayerSession[],
  opts: BotOptions = {},
): Promise<BotStats> {
  const logs = players.map((p) => p.socket);
  const stats = createBotStats();
  const maxActions = opts.maxActions ?? 120;
  const maxIdleMs = opts.maxIdleMs ?? 30_000;
  const timeout = opts.actionTimeout ?? 25_000;
  const log = opts.log ?? (() => undefined);
  let auctionActions = 0;
  let lastPhase = '';
  let idleSince = Date.now();

  while (stats.botActions < maxActions) {
    refreshBotStats(stats, logs);
    const latest = latestGameUpdate(logs);
    const game = latest?.payload.game ?? null;
    if (opts.stopWhen?.({ game, stats, logs })) break;
    if (game?.phase === 'game_over') {
      stats.gameOver = true;
      break;
    }
    if (game && game.phase !== 'auction' && lastPhase === 'auction') auctionActions = 0;
    if (game) lastPhase = game.phase;

    let acted = false;

    // 1) Barra fine partita
    for (const p of players) {
      if (await isLocatorVisible(p.page.locator('.hud-dock-wrap .phase-bar--gameover'))) {
        stats.gameOver = true;
        acted = true;
        break;
      }
    }
    if (stats.gameOver) break;
    if (acted) continue;

    // 2) Debito
    for (const p of players) {
      const bar = p.page.locator('.hud-dock-wrap .phase-bar--debt');
      if (!(await isLocatorVisible(bar))) continue;
      const confirm = bar.locator('.debt-confirm');
      if (await isLocatorVisible(confirm)) {
        await clickAndAwaitGameUpdate(
          p.page,
          confirm.getByRole('button', { name: /Conferma bancarotta/ }),
          logs,
          timeout,
        );
        stats.botBankruptcies += 1;
      } else {
        const payBtn = bar.getByRole('button', { name: /^Paga €/ });
        if (await payBtn.isEnabled().catch(() => false)) {
          await clickAndAwaitGameUpdate(p.page, payBtn, logs, timeout);
          stats.botDebtPayments += 1;
        } else {
          await bar.getByRole('button', { name: /Dichiara bancarotta/ }).click();
          const confirmBtn = bar.getByRole('button', { name: /Conferma bancarotta/ });
          await confirmBtn.waitFor({ state: 'visible', timeout: 10_000 });
          await clickAndAwaitGameUpdate(p.page, confirmBtn, logs, timeout);
          stats.botBankruptcies += 1;
        }
      }
      stats.botActions += 1;
      acted = true;
      break;
    }
    if (acted) {
      idleSince = Date.now();
      continue;
    }

    // 3) Carta (solo per chi pesca: "Ho letto, continua")
    for (const p of players) {
      const bar = p.page.locator('.hud-dock-wrap .phase-bar--card');
      if (!(await isLocatorVisible(bar))) continue;
      const payload = p.socket.gameUpdates.at(-1);
      if (opts.onCardPending && payload) {
        await opts.onCardPending({
          puller: p,
          others: players.filter((other) => other !== p),
          payload,
          game: payload.game,
        });
      }
      const continueBtn = bar.getByRole('button', { name: /Ho letto, continua/ });
      await clickAndAwaitGameUpdate(p.page, continueBtn, logs, timeout);
      stats.botCardResolves += 1;
      stats.botActions += 1;
      acted = true;
      break;
    }
    if (acted) {
      idleSince = Date.now();
      continue;
    }

    // 4) Acquisto (barra in basso, contratto in 3D)
    for (const p of players) {
      const bar = p.page.locator('.hud-dock-wrap .phase-bar--purchase');
      if (!(await isLocatorVisible(bar))) continue;
      const buyBtn = bar.getByRole('button', { name: /^Compra €/ });
      const declineBtn = bar.getByRole('button', { name: /^Rifiuta/ });
      const canAfford = await buyBtn.isEnabled().catch(() => false);
      const propertyName = (await bar.locator('.action-dock__title').innerText()).trim();
      const pending = game?.pendingPurchase;
      const buyerPlayer = game?.players.find((pl) => pl.id === pending?.playerId);
      const price = pending?.price ?? parseMoney(await buyBtn.innerText());
      const info: PurchaseInfo = {
        propertyName,
        price,
        buyer: p,
        buyerCash: buyerPlayer?.cash ?? 0,
        canAfford,
        stats,
        game: game!,
      };
      const decision = opts.onPurchase ? opts.onPurchase(info) : canAfford ? 'buy' : 'decline';
      if (decision === 'buy' && canAfford) {
        await clickAndAwaitGameUpdate(p.page, buyBtn, logs, timeout);
        stats.botBuys += 1;
        log(`[${p.name}] acquista ${propertyName} per ${price}`);
      } else {
        await clickAndAwaitGameUpdate(p.page, declineBtn, logs, timeout);
        stats.botDeclines += 1;
        log(`[${p.name}] rifiuta ${propertyName}`);
      }
      stats.botActions += 1;
      acted = true;
      break;
    }
    if (acted) {
      idleSince = Date.now();
      continue;
    }

    // 5) Asta (barra in basso per tutti, nessun modale)
    const auctionPages: PlayerSession[] = [];
    for (const p of players) {
      if (await isLocatorVisible(p.page.locator('.hud-dock-wrap .phase-bar--auction'))) {
        auctionPages.push(p);
      }
    }
    if (auctionPages.length > 0) {
      for (const p of auctionPages) {
        const bidForm = p.page.locator('.hud-dock-wrap .phase-bar--auction form.auction-bar__bid');
        if (!(await isLocatorVisible(bidForm))) continue;
        const submit = bidForm.locator('.auction-bar__submit');
        const input = bidForm.locator('input[type="number"]');
        const passBtn = bidForm.locator('.auction-bar__pass');
        const minBid = game?.auction?.minBid;
        const me = game?.players.find((pl) => pl.name === p.name);
        const canBid = auctionActions < 2 && minBid !== undefined && Boolean(me && me.cash >= minBid);
        if (canBid) {
          await input.fill(String(minBid));
          await expect(submit).toBeEnabled({ timeout: 5_000 });
          await clickAndAwaitGameUpdate(p.page, submit, logs, timeout);
          stationAuctionLog(log, 'offerta', p.name, minBid);
          stats.botAuctionBids += 1;
        } else {
          await passBtn.waitFor({ state: 'visible', timeout: 5_000 });
          await clickAndAwaitGameUpdate(p.page, passBtn, logs, timeout);
          stationAuctionLog(log, 'passo', p.name);
          stats.botAuctionPasses += 1;
        }
        auctionActions += 1;
        stats.botActions += 1;
        acted = true;
        break;
      }
      if (acted) {
        idleSince = Date.now();
        continue;
      }
    }

    // 6) Azione principale del turno: tiro dadi
    for (const p of players) {
      const rollBtn = p.page.locator('.hud-dock-wrap button.dock-primary');
      if ((await isLocatorVisible(rollBtn)) && (await rollBtn.isEnabled().catch(() => false))) {
        await clickAndAwaitGameUpdate(p.page, rollBtn, logs, timeout);
        stats.botRolls += 1;
        stats.botActions += 1;
        acted = true;
        break;
      }
    }
    if (acted) {
      idleSince = Date.now();
      continue;
    }

    // 7) Fine turno
    for (const p of players) {
      const endBtn = p.page.locator('.hud-dock-wrap').getByRole('button', { name: /^Fine turno$/ });
      if ((await isLocatorVisible(endBtn)) && (await endBtn.isEnabled().catch(() => false))) {
        await clickAndAwaitGameUpdate(p.page, endBtn, logs, timeout);
        stats.botEndTurns += 1;
        stats.botActions += 1;
        acted = true;
        break;
      }
    }
    if (acted) {
      idleSince = Date.now();
      continue;
    }

    if (Date.now() - idleSince > maxIdleMs) {
      refreshBotStats(stats, logs);
      const states: string[] = [];
      for (const p of players) {
        const text = await p.page
          .locator('.ui-hud')
          .innerText()
          .catch(() => '');
        const buttons = await p.page
          .locator('.ui-hud button:visible')
          .allInnerTexts()
          .catch(() => []);
        states.push(`${p.name}: ${text.replace(/\s+/g, ' ').slice(0, 300)} [${buttons.join('|').replace(/\s+/g, ' ')}]`);
      }
      throw new Error(
        `Bot bloccato (fase=${stats.phase}, azione=${stats.botActions}, turno=${stats.turnNumber}). ` +
          `Stato: ${JSON.stringify({ phase: stats.phase, activePlayerId: stats.activePlayerId, seq: latest?.payload.game.seq })}. ` +
          states.join(' || '),
      );
    }
    await sleep(100);
  }

  refreshBotStats(stats, logs);
  return stats;
}

function stationAuctionLog(
  log: (message: string) => void,
  action: string,
  name: string,
  amount?: number,
): void {
  log(`[asta] ${name}: ${action}${amount !== undefined ? ` ${amount}` : ''}`);
}

/* -------------------------------------------------------------------------- */
/*                          Verifiche su frame e carte pubbliche              */
/* -------------------------------------------------------------------------- */

export interface CardObservation {
  puller: PlayerSession;
  others: PlayerSession[];
  cardId: string;
  text: string;
  seq: number;
  deck: string;
}

/**
 * Verifica che durante la pesca di una carta (UI Fase 2 "Solo carte"):
 * - chi pesca riceva CardRevealed (con contenuto), veda SOLO "Ho letto, continua"
 *   e nessun testo visibile della carta (che vive in 3D e nella live region sr-only);
 * - gli altri ricevano la stessa carta (CardRevealed e pendingCard completi), il banner
 *   "X ha pescato … e sta leggendo…" senza pulsanti e il testo nella live region sr-only;
 * - CardDrawn resti senza contenuto;
 * - nessuna modale [role=dialog] di gioco.
 */
export async function assertPendingCardPublic(
  info: CardPendingInfo,
  observations: CardObservation[],
): Promise<void> {
  const { puller, others, payload, game } = info;
  const pending = payload.game.pendingCard;
  expect(pending, 'pendingCard presente per chi pesca').not.toBeNull();
  expect(pending!.playerId).toBe(playerIdByName(payload.game, puller.name));
  expect(pending!.cardId).toBeTruthy();
  expect(pending!.text).toBeTruthy();
  const cardId = pending!.cardId!;
  const text = pending!.text!;

  const revealed = payload.events.find(
    (e) => e.type === 'CardRevealed' && e.playerId === pending!.playerId,
  );
  expect(revealed, 'CardRevealed nel frame di chi pesca').toBeTruthy();
  if (revealed && revealed.type === 'CardRevealed') {
    expect(revealed.cardId).toBe(cardId);
    expect(revealed.text).toBe(text);
  }

  const cardBar = puller.page.locator('.hud-dock-wrap .phase-bar--card');
  await expect(cardBar).toBeVisible();
  const confirmBtn = cardBar.getByRole('button', { name: /Ho letto, continua/ });
  await expect(confirmBtn).toBeVisible();
  await expect(cardBar.locator('button')).toHaveCount(1);
  await expect(puller.page.locator('.hud-dock-wrap')).not.toContainText(/Lancia i dadi|Fine turno|Compra €/);
  await expect(puller.page.locator('.card-modal')).toHaveCount(0);
  await expect(puller.page.locator('[role="dialog"]')).toHaveCount(0);

  // Il testo della carta NON è visibile nel DOM dell'HUD: solo nella live region sr-only.
  const pullerVisible = await visibleHudText(puller.page);
  expect(pullerVisible, 'testo carta non deve essere visibile per chi pesca').not.toContain(text);
  const pullerSr = await srOnlyHudText(puller.page);
  expect(pullerSr, 'testo carta annunciato in sr-only per chi pesca').toContain(text);
  expect(pullerSr).toMatch(/Carta (Probabilità|Imprevisti):/);

  observations.push({
    puller,
    others,
    cardId,
    text,
    seq: revealed?.seq ?? payload.game.seq,
    deck: pending!.deck,
  });

  // Frame già ricevuti da chi pesca: contengono CardRevealed per questa carta.
  const pullerRevealFrame = gameUpdateFrameOf(
    puller.socket,
    (p) => p.events.some((e) => e.type === 'CardRevealed' && e.cardId === cardId),
  );
  expect(pullerRevealFrame, `frame CardRevealed mancante per ${puller.name}`).toBeTruthy();

  for (const other of others) {
    // La vista dell'altro contiene la stessa carta, per intero.
    await waitForGame(
      [other.socket],
      (g) => g.phase === 'pending_card' && g.pendingCard?.cardId === cardId,
      { message: `carta pendente mancante per ${other.name}` },
    );
    const otherLatest = other.socket.gameUpdates.at(-1)!;
    expect(otherLatest.game.pendingCard, 'stessa carta per tutti').toEqual(pending);
    expect(
      otherLatest.events.some((e) => e.type === 'CardRevealed' && e.cardId === cardId && e.text === text),
      `CardRevealed mancante per ${other.name}`,
    ).toBe(true);
    for (const event of otherLatest.events) {
      if (event.type === 'CardDrawn') {
        expect(Object.prototype.hasOwnProperty.call(event, 'cardId')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(event, 'text')).toBe(false);
      }
    }

    // Banner di lettura senza pulsanti né modali; il testo vive in 3D e nella live region.
    await expect(other.page.locator('.card-modal')).toHaveCount(0);
    await expect(other.page.locator('.hud-dock-wrap .phase-bar--card')).toHaveCount(0);
    await expect(other.page.locator('.hud-dock-wrap')).toContainText(
      new RegExp(`${puller.name} ha pescato (Probabilità|Imprevisti) e sta leggendo`),
    );
    await expect(other.page.getByRole('button', { name: /Ho letto, continua/ })).toHaveCount(0);
    await expect(other.page.locator('[role="dialog"]')).toHaveCount(0);
    expect(await visibleHudText(other.page)).not.toContain(text);
    await expect
      .poll(() => srOnlyHudText(other.page), { message: `testo carta non annunciato a ${other.name}` })
      .toContain(text);
  }
}

/** Verifica a fine partita: per ogni pesca tutti hanno ricevuto CardRevealed e poi CardResolved. */
export function assertCardObservationsPublic(observations: CardObservation[]): void {
  for (const obs of observations) {
    for (const session of [obs.puller, ...obs.others]) {
      const frames = session.socket.frames;
      const revealedIdx = frames.findIndex((f) => frameContainsRevealedFor(f, obs.cardId));
      expect(revealedIdx, `CardRevealed (${obs.cardId}) mancante per ${session.name}`).toBeGreaterThanOrEqual(0);
      expect(frames[revealedIdx]!.raw).toContain(obs.cardId);
      const resolvedAfter = frames.slice(revealedIdx).some((f) => frameContainsResolvedFor(f, obs.cardId));
      expect(resolvedAfter, `CardResolved non ricevuto da ${session.name}`).toBe(true);
    }
  }
}

/* -------------------------------------------------------------------------- */
/*                              Varie ed eventuali                            */
/* -------------------------------------------------------------------------- */

export async function expectNoHorizonalOverflow(page: Page, label: string): Promise<void> {
  const sizes = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
  }));
  expect(
    sizes.scrollWidth,
    `${label}: documentElement.scrollWidth ${sizes.scrollWidth} > innerWidth ${sizes.innerWidth}`,
  ).toBeLessThanOrEqual(sizes.innerWidth + 1);
  expect(
    sizes.bodyScrollWidth,
    `${label}: body.scrollWidth ${sizes.bodyScrollWidth} > innerWidth ${sizes.innerWidth}`,
  ).toBeLessThanOrEqual(sizes.innerWidth + 1);
}

export async function expectLocatorHorizontallyInViewport(
  locator: Locator,
  viewportWidth: number,
  label: string,
): Promise<void> {
  await expect(locator, `${label}: non visibile`).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `${label}: boundingBox assente`).not.toBeNull();
  expect(box!.x, `${label}: x=${box!.x} fuori viewport`).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width, `${label}: lato destro ${box!.x + box!.width} > ${viewportWidth}`).toBeLessThanOrEqual(
    viewportWidth + 1,
  );
}
