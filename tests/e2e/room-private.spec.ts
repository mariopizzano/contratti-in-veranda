import { test, expect } from '@playwright/test';
import {
  activePlayerNameOnHud,
  createRoomAsHost,
  ensureLobbyAdvancedOpen,
  eventsOfType,
  expectLobbyPlayers,
  expectNoErrors,
  gotoHome,
  joinRoomFromHome,
  joinRoomViaInvite,
  openPlayer,
  readHudPlayers,
  startGameFromLobby,
} from './helpers';

test.describe('Stanza privata — flusso due browser', () => {
  test('Alice crea la stanza, Bob entra da invito con pedina, lobby e avvio partita con HUD e canvas', async ({
    browser,
  }) => {
    const alice = await openPlayer(browser, 'Alice', { viewport: { width: 1440, height: 900 } });
    const bob = await openPlayer(browser, 'Bob', { viewport: { width: 1440, height: 900 } });

    try {
      // ------------------------------ Home ------------------------------
      await gotoHome(alice);
      await expect(alice.page.locator('#create-name')).toBeVisible();
      await expect(alice.page.locator('#home-title')).toContainText('Il gioco che prende vita');
      await expect(alice.page.locator('[data-ui-error-banner]')).toHaveCount(0);

      // ---------------------------- Creazione ---------------------------
      const code = await createRoomAsHost(alice);
      expect(code).toMatch(/^[A-Z0-9]{6}$/);
      expect(new URL(alice.page.url()).pathname).toBe(`/r/${code}`);
      await expect(alice.page.locator('.lobby-code')).toHaveText(code);
      await expect(alice.page.locator('.lobby-invite__url')).toHaveText(new RegExp(`/r/${code}$`));
      await expect(alice.page.getByRole('button', { name: /Copia link invito/ })).toBeVisible();
      await expect(alice.page.locator('.lobby-players li')).toHaveCount(1);
      await expect(alice.page.locator('.lobby-players')).toContainText('Alice');
      await expect(alice.page.locator('.lobby-players .tag--host')).toBeVisible();
      await expect(alice.page.locator('.lobby-players .tag--me')).toBeVisible();
      // Con un solo giocatore l'avvio è disabilitato.
      await expect(alice.page.getByRole('button', { name: 'Avvia partita' })).toBeDisabled();
      await expect(alice.page.locator('#lobby-cash')).toBeVisible();
      // Nuova opzione Fase 2 presente nelle impostazioni host (dentro details, default off).
      await ensureLobbyAdvancedOpen(alice.page);
      await expect(alice.page.locator('#lobby-build-without-monopoly')).toBeVisible();
      await expect(alice.page.locator('#lobby-build-without-monopoly')).toHaveAttribute('aria-checked', 'false');

      // ------------------------------ Invito ----------------------------
      await bob.page.goto(`/r/${code}`, { waitUntil: 'domcontentloaded' });
      await expect(bob.page.locator('.lobby-entry')).toBeVisible();
      await expect(bob.page.locator('.lobby-entry')).toContainText(`Entra nella stanza ${code}`);
      await expect(bob.page.locator('#lobby-join-name')).toBeVisible();

      await bob.page.locator('#lobby-join-name').fill('Bob');
      // Bob sceglie una pedina libera (Automobile) dal selettore del form d'ingresso.
      const tokenPicker = bob.page.locator('.lobby-entry .token-picker');
      await tokenPicker.locator('label.token-option', { hasText: 'Automobile' }).click();
      await expect(
        tokenPicker.locator('label.token-option', { hasText: 'Automobile' }).locator('input'),
      ).toBeChecked();

      await bob.page.getByRole('button', { name: `Entra nella stanza ${code}` }).click();
      await expect(bob.page.locator('.lobby-code')).toHaveText(code);
      await expect(bob.page.locator('.lobby-players li')).toHaveCount(2);
      expect(new URL(bob.page.url()).pathname).toBe(`/r/${code}`);

      // ------------------------------ Lobby -----------------------------
      await expectLobbyPlayers(alice.page, ['Alice', 'Bob']);
      await expectLobbyPlayers(bob.page, ['Alice', 'Bob']);

      const aliceRow = alice.page.locator('.lobby-players li', { hasText: 'Alice' });
      const bobRow = alice.page.locator('.lobby-players li', { hasText: 'Bob' });
      await expect(aliceRow.locator('.tag--host')).toBeVisible();
      await expect(aliceRow.locator('.tag--me')).toBeVisible();
      await expect(bobRow.locator('.tag--guest')).toBeVisible();
      await expect(bobRow).toContainText('Automobile');
      await expect(aliceRow).toContainText('Cappello a cilindro');
      await expect(bobRow.getByRole('button', { name: /Rimuovi Bob dalla stanza/ })).toBeVisible();
      await expect(alice.page.getByRole('button', { name: 'Avvia partita' })).toBeEnabled();

      // Bob (ospite) non vede i controlli dell'host.
      await expect(bob.page.getByRole('button', { name: 'Avvia partita' })).toHaveCount(0);
      await expect(bob.page.locator('#lobby-cash')).toHaveCount(0);
      await expect(bob.page.locator('.lobby-settings')).toHaveCount(0);
      await expect(bob.page.locator('.lobby-kick')).toHaveCount(0);
      await expect(bob.page.locator('.lobby-waiting-note')).toContainText('In attesa che');
      await expect(bob.page.locator('.rules-list')).toContainText('Classico');
      await expect(bob.page.locator('.rules-list')).toContainText('Costruzione senza monopolio');
      await expect(bob.page.locator('.lobby-players li', { hasText: 'Bob' }).locator('.lobby-player__token-name')).toContainText(
        'Automobile',
      );

      // ------------------------------ Avvio -----------------------------
      await startGameFromLobby(alice, [bob]);

      for (const [label, player] of [
        ['Alice', alice],
        ['Bob', bob],
      ] as const) {
        await expect(player.page.locator('.ui-hud'), `${label}: HUD visibile`).toBeVisible();
        await expect(player.page.locator('.app-stage canvas'), `${label}: canvas 3D`).toHaveCount(1);
        await expect(player.page.locator('.app-stage canvas'), `${label}: canvas visibile`).toBeVisible();
        await expect(player.page.locator('.hud-room__code')).toHaveText(code);
        await expect(player.page.locator('.hud-strip .hud-player')).toHaveCount(2);
        await expect(player.page.locator('.hud-rail .hud-rail-card')).toHaveCount(2);
        await expect(player.page.locator('.lobby-players')).toHaveCount(0);
        // Nuova top bar "Solo carte": 4 azioni (proprietà, scambia, camera, menu).
        const actions = player.page.locator('.hud-actions');
        await expect(actions.locator('.hud-action')).toHaveCount(4);
        await expect(actions.getByRole('button', { name: 'Le mie proprietà', exact: true })).toBeVisible();
        await expect(actions.getByRole('button', { name: 'Scambia', exact: true })).toBeVisible();
        await expect(actions.getByRole('button', { name: /^Camera: Panoramica/ })).toBeVisible();
        await expect(actions.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
        await expect(player.page.locator('[role="dialog"]')).toHaveCount(0);
      }

      // Entrambi vedono gli stessi giocatori, saldi e giocatore attivo.
      const aliceHud = await readHudPlayers(alice.page);
      const bobHud = await readHudPlayers(bob.page);
      expect(aliceHud.map((p) => p.name)).toEqual(['Alice', 'Bob']);
      expect(bobHud.map((p) => p.name)).toEqual(['Alice', 'Bob']);
      expect(aliceHud.map((p) => p.cash)).toEqual([1500, 1500]);
      expect(bobHud.map((p) => p.cash)).toEqual([1500, 1500]);
      expect(aliceHud.filter((p) => p.active)).toHaveLength(1);
      expect(bobHud.filter((p) => p.active)).toHaveLength(1);
      const activeOnAlice = await activePlayerNameOnHud(alice.page);
      const activeOnBob = await activePlayerNameOnHud(bob.page);
      expect(activeOnAlice).toBe(activeOnBob);
      expect(['Alice', 'Bob']).toContain(activeOnAlice);

      // Frame WebSocket: entrambi hanno ricevuto lo snapshot iniziale con GameStarted/TurnStarted.
      for (const player of [alice, bob]) {
        const snapshots = player.socket.gameUpdates.filter((u) => u.reset && u.events.some((e) => e.type === 'GameStarted'));
        expect(snapshots.length, `${player.name}: snapshot GameStarted`).toBeGreaterThanOrEqual(1);
        expect(player.socket.wsCount, `${player.name}: connessione WebSocket`).toBeGreaterThanOrEqual(1);
      }
      const startedEvents = eventsOfType([alice.socket, bob.socket], 'GameStarted');
      expect(startedEvents).toHaveLength(1);
      expect(eventsOfType([alice.socket], 'TurnStarted')[0]).toMatchObject({ turnNumber: 1 });

      expectNoErrors(alice.diagnostics, bob.diagnostics);
    } finally {
      await bob.close();
      await alice.close();
    }
  });

  test('kick dell’ospite e uscita volontaria aggiornano la lobby', async ({ browser }) => {
    const alice = await openPlayer(browser, 'Alice');
    const bob = await openPlayer(browser, 'Bob');

    try {
      const code = await createRoomAsHost(alice);
      await joinRoomViaInvite(bob, code);
      await expectLobbyPlayers(alice.page, ['Alice', 'Bob']);
      await expect(alice.page.getByRole('button', { name: 'Avvia partita' })).toBeEnabled();

      // ---------------------- Kick di Bob da parte di Alice ----------------------
      await alice.page.getByRole('button', { name: 'Rimuovi Bob dalla stanza' }).click();
      await expect(alice.page.locator('.lobby-players li')).toHaveCount(1);
      await expect(alice.page.locator('.lobby-players')).not.toContainText('Bob');
      await expect(alice.page.getByRole('button', { name: 'Avvia partita' })).toBeDisabled();
      await expect(alice.page.locator('.lobby-kick')).toHaveCount(0);

      // Bob viene riportato alla home con il messaggio gestito.
      await bob.page.waitForURL((url) => new URL(url).pathname === '/', { timeout: 20_000 });
      const kickedBanner = bob.page.locator('[data-ui-error-banner]');
      await expect(kickedBanner).toBeVisible();
      await expect(kickedBanner).toContainText(/rimosso dalla stanza/i);
      await expect(bob.page.locator('#create-name')).toBeVisible();
      await expect(bob.page.locator('.ui-hud')).toHaveCount(0);

      // ---------------------- Rientro dalla Home con codice ----------------------
      await joinRoomFromHome(bob, code);
      await expectLobbyPlayers(alice.page, ['Alice', 'Bob']);
      await expect(alice.page.getByRole('button', { name: 'Avvia partita' })).toBeEnabled();
      await expect(bob.page.locator('[data-ui-error-banner]')).toHaveCount(0);

      // ---------------------- Uscita volontaria di Bob ----------------------
      await bob.page.getByRole('button', { name: 'Esci dalla lobby' }).click();
      await bob.page.waitForURL((url) => new URL(url).pathname === '/', { timeout: 20_000 });
      await expect(bob.page.locator('#create-name')).toBeVisible();
      await expect(alice.page.locator('.lobby-players li')).toHaveCount(1);
      await expect(alice.page.locator('.lobby-players')).not.toContainText('Bob');
      await expect(alice.page.getByRole('button', { name: 'Avvia partita' })).toBeDisabled();

      // Nessun errore tecnico; il banner di kick è un errore applicativo gestito.
      expectNoErrors(alice.diagnostics, bob.diagnostics);
    } finally {
      await bob.close();
      await alice.close();
    }
  });
});
