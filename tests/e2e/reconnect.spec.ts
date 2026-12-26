import { test, expect } from '@playwright/test';
import {
  activePlayerNameOnHud,
  attachDiagnostics,
  attachSocketLog,
  createRoomAsHost,
  eventsOfType,
  expectHudToMatch,
  expectNoErrors,
  joinRoomViaInvite,
  latestGame,
  latestGameUpdate,
  openPlayer,
  playGameWithBot,
  playerIdByName,
  readHudPlayers,
  startGameFromLobby,
  updateCounts,
  waitForGame,
  waitForNextGameUpdates,
  waitForPresentationIdle,
  waitForUpdateOnLog,
} from './helpers';

test.describe('Riconnessione e disconnessione a metà partita', () => {
  test('reload del giocatore attivo: rientro automatico con saldo/posizione/turno invariati, poi altra azione', async ({
    browser,
  }) => {
    const alice = await openPlayer(browser, 'Alice');
    const bob = await openPlayer(browser, 'Bob');

    try {
      const code = await createRoomAsHost(alice, { startingCash: 3000, auction: false });
      await joinRoomViaInvite(bob, code);
      await startGameFromLobby(alice, [bob]);
      // La stanza è ricordata in localStorage per il rientro automatico dopo reload.
      expect(await alice.page.evaluate(() => localStorage.getItem('mono_room'))).toBe(code);
      expect(await bob.page.evaluate(() => localStorage.getItem('mono_room'))).toBe(code);

      // Giochiamo 3 turni pieni e ci fermiamo all'inizio del 4° (fase awaiting_roll).
      const stats = await playGameWithBot([alice, bob], {
        maxActions: 200,
        onPurchase: () => 'decline',
        stopWhen: ({ stats: s, game }) =>
          s.gameOver || (s.turnEnded >= 3 && game?.phase === 'awaiting_roll'),
      });
      expect(stats.turnEnded).toBeGreaterThanOrEqual(3);
      const before = latestGame([alice.socket, bob.socket])!;
      expect(before.phase).toBe('awaiting_roll');
      expect(before.turnNumber).toBeGreaterThanOrEqual(4);
      expect(before.players.map((p) => p.bankrupt)).toEqual([false, false]);

      const activeId = before.activePlayerId;
      const activeName = before.players.find((p) => p.id === activeId)!.name;
      const reloaded = activeName === 'Alice' ? alice : bob;
      const other = reloaded === alice ? bob : alice;

      // Stato DOM e HUD coerenti prima del reload.
      await waitForPresentationIdle(alice.page);
      await waitForPresentationIdle(bob.page);
      await expectHudToMatch(alice.page, before);
      await expectHudToMatch(bob.page, before);
      const activeHud = await readHudPlayers(reloaded.page);
      expect(activeHud.find((p) => p.active)?.name).toBe(reloaded.name);
      await expect(reloaded.page.locator('.hud-dock-wrap button.dock-primary')).toBeVisible();
      await expect(reloaded.page.locator('.hud-dock-wrap button.dock-primary')).toBeEnabled();
      await expect(other.page.locator('.ui-hud')).toBeVisible();

      // Snapshot per il rientro.
      const beforeReload = {
        reloadedUpdates: reloaded.socket.gameUpdates.length,
        otherUpdates: other.socket.gameUpdates.length,
        otherRoomUpdates: other.socket.roomUpdates.length,
        wsCount: reloaded.socket.wsCount,
      };

      // ------------------------------ Reload ------------------------------
      await reloaded.page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 });

      // Rientro automatico: nessun form di ingresso, HUD ripristinato con lo stesso nome.
      await expect(reloaded.page.locator('.ui-hud')).toBeVisible({ timeout: 30_000 });
      await expect(reloaded.page.locator('#lobby-join-name')).toHaveCount(0);
      expect(new URL(reloaded.page.url()).pathname).toBe(`/r/${code}`);
      expect(await reloaded.page.evaluate(() => localStorage.getItem('mono_room'))).toBe(code);
      const meAfterReload = (await readHudPlayers(reloaded.page)).find((p) => p.me);
      expect(meAfterReload?.name, 'nome del giocatore preservato dopo il rientro').toBe(reloaded.name);

      // Snapshot di rientro (reset:true) con lo stesso stato di prima del reload.
      const snapshot = await waitForUpdateOnLog(
        reloaded.socket,
        beforeReload.reloadedUpdates,
        (p) => p.reset === true && p.game.phase === 'awaiting_roll',
        30_000,
      );
      expect(snapshot.game).toEqual(before);
      await expect(reloaded.page.locator('.hud-room__code')).toHaveText(code);
      await expectHudToMatch(reloaded.page, snapshot.game);

      // L'altro continua a vedere lo stato aggiornato e la stanza lo mostra di nuovo connesso.
      await expect(other.page.locator('.ui-hud')).toBeVisible();
      await expectHudToMatch(other.page, before);
      await expect
        .poll(
          () => {
            const updates = other.socket.roomUpdates.slice(beforeReload.otherRoomUpdates);
            const latestRoom = updates.at(-1);
            const reconnectedPlayer = latestRoom?.players?.find((p: any) => p.name === reloaded.name);
            return {
              sawDisconnect: updates.some((u) =>
                (u.players ?? []).some((p: any) => p.name === reloaded.name && p.connected === false),
              ),
              connectedNow: reconnectedPlayer?.connected === true,
            };
          },
          { timeout: 15_000, intervals: [100, 200, 300] },
        )
        .toEqual({ sawDisconnect: true, connectedNow: true });

      // L'altro non ha ricevuto errori e il suo HUD è ancora coerente.
      await expect(other.page.locator('[data-ui-error-banner]')).toHaveCount(0);

      // -------------------- Un'altra azione dopo il rientro --------------------
      const seqBeforeAction = snapshot.game.seq;
      const updateCountsBefore = updateCounts([alice.socket, bob.socket]);
      const rollBtn = reloaded.page.locator('.hud-dock-wrap button.dock-primary');
      await expect(rollBtn).toBeVisible();
      await expect(rollBtn).toBeEnabled();
      await rollBtn.click();
      await waitForNextGameUpdates([alice.socket, bob.socket], updateCountsBefore, 25_000);
      const afterAction = await waitForGame(
        [alice.socket, bob.socket],
        (g) => g.seq > seqBeforeAction,
        { message: 'nessun nuovo stato dopo il tiro successivo al rientro' },
      );
      expect(afterAction.game.seq).toBeGreaterThan(seqBeforeAction);
      const newEvents = eventsOfType([alice.socket, bob.socket], 'DiceRolled').filter(
        (e) => e.seq > seqBeforeAction,
      );
      expect(newEvents.length, 'DiceRolled dopo il rientro').toBeGreaterThanOrEqual(1);
      expect(newEvents[0]!.playerId).toBe(activeId);

      // Entrambi hanno ricevuto lo stesso aggiornamento e l'HUD dell'altro si è aggiornato.
      const reloadedLatest = latestGameUpdate([reloaded.socket])!.payload.game;
      const otherLatest = latestGameUpdate([other.socket])!.payload.game;
      expect(otherLatest.seq).toBe(reloadedLatest.seq);
      expect(otherLatest.phase).toBe(reloadedLatest.phase);
      expect(otherLatest.activePlayerId).toBe(reloadedLatest.activePlayerId);
      expect(otherLatest.players).toEqual(reloadedLatest.players);
      await expectHudToMatch(reloaded.page, reloadedLatest);
      await expectHudToMatch(other.page, otherLatest);
      await expect(other.page.locator('[data-ui-error-banner]')).toHaveCount(0);
      expect(reloaded.socket.wsCount).toBeGreaterThan(beforeReload.wsCount);

      expectNoErrors(alice.diagnostics, bob.diagnostics);
    } finally {
      await bob.close();
      await alice.close();
    }
  });

  test('disconnessione del giocatore attivo: l’altro vede offline e "In attesa di …", poi rientro automatico e gioco che continua', async ({
    browser,
  }) => {
    const alice = await openPlayer(browser, 'Alice');
    const bob = await openPlayer(browser, 'Bob');

    try {
      const code = await createRoomAsHost(alice, { startingCash: 3000, auction: false });
      await joinRoomViaInvite(bob, code);
      await startGameFromLobby(alice, [bob]);

      await waitForPresentationIdle(alice.page);
      await waitForPresentationIdle(bob.page);
      const activeName = await activePlayerNameOnHud(alice.page);
      const active = activeName === 'Alice' ? alice : bob;
      const other = active === alice ? bob : alice;
      const activeBefore = latestGame([alice.socket, bob.socket])!;
      const activeId = playerIdByName(activeBefore, active.name);
      expect(activeBefore.phase).toBe('awaiting_roll');
      expect(activeBefore.activePlayerId).toBe(activeId);
      await expect(active.page.locator('.hud-dock-wrap button.dock-primary')).toBeVisible();
      const otherRoomUpdatesBefore = other.socket.roomUpdates.length;

      // -------------------- Chiusura pagina del giocatore attivo --------------------
      await active.page.close();

      await expect(other.page.locator('.hud-rail-card.is-offline')).toHaveCount(1);
      await expect(other.page.locator('.hud-rail-card.is-offline .hud-rail-card__name')).toHaveText(active.name);
      await expect(other.page.locator('.hud-rail-card.is-offline .hud-rail-card__offline')).toBeVisible();
      await expect(other.page.locator('.hud-strip .hud-player.is-offline')).toHaveCount(1);
      const offlineBar = other.page.locator('.hud-dock-wrap .action-dock--offline');
      await expect(offlineBar).toBeVisible({ timeout: 15_000 });
      await expect(offlineBar).toContainText(`In attesa di ${active.name}`);
      await expect(offlineBar).toContainText('offline');
      await expect
        .poll(
          () =>
            other.socket.roomUpdates
              .slice(otherRoomUpdatesBefore)
              .some((u) => (u.players ?? []).some((p: any) => p.name === active.name && p.connected === false)),
          { timeout: 15_000, intervals: [100, 200, 300] },
        )
        .toBe(true);

      // -------------------- Riapertura pagina: rientro automatico --------------------
      const page2 = await active.context.newPage();
      const diag2 = attachDiagnostics(page2, `${active.name} (rientro)`);
      const socket2 = attachSocketLog(page2, `${active.name} (rientro)`);
      const seqBefore = activeBefore.seq;
      await page2.goto(`/r/${code}`, { waitUntil: 'domcontentloaded' });
      await expect(page2.locator('.ui-hud')).toBeVisible({ timeout: 30_000 });
      await expect(page2.locator('#lobby-join-name')).toHaveCount(0);
      expect(new URL(page2.url()).pathname).toBe(`/r/${code}`);
      const meRejoined = (await readHudPlayers(page2)).find((p) => p.me);
      expect(meRejoined?.name, 'stesso giocatore dopo il rientro').toBe(active.name);

      const snapshot = await waitForUpdateOnLog(
        socket2,
        0,
        (p) => p.reset === true && p.game.phase === 'awaiting_roll',
        30_000,
      );
      expect(snapshot.game.players.map((p) => p.name)).toEqual(activeBefore.players.map((p) => p.name));
      expect(snapshot.game.players.find((p) => p.id === activeId)?.cash).toBe(
        activeBefore.players.find((p) => p.id === activeId)?.cash,
      );

      // L'altro vede il rientro: badge offline sparito e barra di attesa normale.
      await expect(other.page.locator('.hud-rail-card.is-offline')).toHaveCount(0);
      await expect(other.page.locator('.hud-strip .hud-player.is-offline')).toHaveCount(0);
      await expect(other.page.locator('.hud-dock-wrap .action-dock--offline')).toHaveCount(0);
      await expect(other.page.locator('.hud-dock-wrap')).toContainText(`Turno di ${active.name}`);
      await expect
        .poll(
          () =>
            other.socket.roomUpdates
              .slice(otherRoomUpdatesBefore)
              .at(-1)
              ?.players?.find((p: any) => p.name === active.name)?.connected === true,
          { timeout: 15_000, intervals: [100, 200, 300] },
        )
        .toBe(true);

      // -------------------- Il gioco continua: l'attivo tira i dadi --------------------
      await expect(page2.locator('.hud-dock-wrap')).not.toContainText('Azione in corso');
      const rollBtn = page2.locator('.hud-dock-wrap button.dock-primary');
      await expect(rollBtn).toBeVisible();
      await expect(rollBtn).toBeEnabled();
      // Il vecchio socket del giocatore chiuso non riceve più nulla: usiamo l'altro e il nuovo.
      const countsBefore = updateCounts([other.socket, socket2]);
      await rollBtn.click();
      await waitForNextGameUpdates([other.socket, socket2], countsBefore, 25_000);
      const after = await waitForGame(
        [other.socket, socket2],
        (g) => g.seq > seqBefore,
        { message: 'nessun update dopo il tiro successivo al rientro' },
      );
      const rolls = eventsOfType([other.socket, socket2], 'DiceRolled').filter(
        (e) => e.seq > seqBefore,
      );
      expect(rolls.length).toBeGreaterThanOrEqual(1);
      expect(rolls[0]!.playerId).toBe(activeId);
      expect(after.game.seq).toBeGreaterThan(seqBefore);

      await expectHudToMatch(page2, after.game);
      await expectHudToMatch(other.page, after.game);
      await expect(other.page.locator('[data-ui-error-banner]')).toHaveCount(0);

      expectNoErrors(alice.diagnostics, bob.diagnostics, diag2);
    } finally {
      await bob.close();
      await alice.close();
    }
  });
});
