import { test, expect } from '@playwright/test';
import {
  closeGallery,
  closeMenu,
  createRoomAsHost,
  eventsOfType,
  expectHudToMatch,
  expectLocatorHorizontallyInViewport,
  expectNoErrors,
  expectNoHorizonalOverflow,
  joinRoomViaInvite,
  latestGame,
  openGallery,
  openMenu,
  openPlayer,
  playGameWithBot,
  playerIdByName,
  startGameFromLobby,
  waitForGame,
  waitForPresentationIdle,
} from './helpers';

const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

test.describe('Tema CC Edition + mobile', () => {
  test('host su viewport mobile 390×844 e ospite desktop: lobby CC, HUD Solo carte senza overflow, galleria/menu e bottoni raggiungibili', async ({
    browser,
  }) => {
    const host = await openPlayer(browser, 'Chiara', { viewport: MOBILE });
    const guest = await openPlayer(browser, 'Dario', { viewport: DESKTOP });

    try {
      const code = await createRoomAsHost(host, { theme: 'cc', auction: false });
      await expect(host.page.locator('label.theme-option--cc')).toHaveClass(/is-selected/);
      await expect(host.page.locator('label.theme-option--cc input[type="radio"]')).toBeChecked();
      await expectNoHorizonalOverflow(host.page, 'lobby mobile (CC)');

      await joinRoomViaInvite(guest, code, { tokenName: 'Cane' });
      await expect(guest.page.locator('.lobby-players li')).toHaveCount(2);
      await expect(guest.page.locator('.lobby-players')).toContainText('Chiara');
      await expect(guest.page.locator('.lobby-players')).toContainText('Dario');
      // L'ospite vede il tema CC nella sintesi regole della lobby.
      await expect(guest.page.locator('.rules-list')).toContainText('CC Edition');
      await expect(guest.page.locator('.rules-list')).not.toContainText('Monopoly Classico');
      await expect(guest.page.locator('.rules-list')).toContainText('Costruzione senza monopolio');
      await expect(host.page.locator('.lobby-players li', { hasText: 'Dario' })).toContainText('Cane');

      await startGameFromLobby(host, [guest]);

      // Tema CC effettivo nello stato di gioco ricevuto via WebSocket.
      const firstUpdate = await waitForGame([host.socket], (g) => g.phase === 'awaiting_roll');
      expect(firstUpdate.game.themeId).toBe('cc');
      expect(firstUpdate.game.options.themeId).toBe('cc');
      for (const player of [host, guest]) {
        await expect(player.page.locator('.hud-room__code')).toHaveText(code);
        await expect(player.page.locator('.app-stage canvas').first()).toBeVisible();
        await expect(player.page.locator('.hud-strip .hud-player')).toHaveCount(2);
        await expect(player.page.locator('.hud-actions .hud-action')).toHaveCount(4);
      }

      // -------------------- HUD mobile senza overflow --------------------
      await expectNoHorizonalOverflow(host.page, 'HUD mobile (CC)');
      await expectHudToMatch(host.page, firstUpdate.game);

      // Tutti i bottoni della top bar sono visibili e dentro il viewport mobile.
      const navButtons = host.page.locator('.hud-actions .hud-action');
      const navCount = await navButtons.count();
      expect(navCount).toBe(4);
      for (let i = 0; i < navCount; i++) {
        const btn = navButtons.nth(i);
        await expect(btn).toBeVisible();
        await expectLocatorHorizontallyInViewport(btn, MOBILE.width, `azione HUD ${i}`);
        const box = await btn.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(MOBILE.width + 1);
      }

      // -------------------- Galleria piena su mobile --------------------
      const propertiesBtn = host.page.locator('.hud-actions').getByRole('button', { name: 'Le mie proprietà' });
      await expectLocatorHorizontallyInViewport(propertiesBtn, MOBILE.width, 'bottone Le mie proprietà');
      await openGallery(host.page);
      await expect(host.page.locator('.gallery-screen #gallery-title')).toHaveText('Le mie proprietà');
      await expect(host.page.locator('.gallery-screen')).toContainText(/PATRIMONIO\s*·\s*CONTRATTI/);
      await expect(host.page.locator('.gallery-empty__title')).toContainText('Non possiedi ancora proprietà');
      await expectNoHorizonalOverflow(host.page, 'galleria proprietà mobile (CC)');
      await expectLocatorHorizontallyInViewport(
        host.page.locator('.gallery-screen').getByRole('button', { name: 'Torna al gioco', exact: true }),
        MOBILE.width,
        'Torna al gioco (galleria mobile)',
      );
      await closeGallery(host.page);
      await expectNoHorizonalOverflow(host.page, 'HUD mobile dopo la galleria (CC)');

      // -------------------- Menu pieno su mobile --------------------
      await openMenu(host.page);
      const menu = host.page.locator('.menu-screen');
      await expect(menu).toContainText('Camera');
      await expect(menu).toContainText('Regole della stanza');
      await expect(menu).toContainText('Costruzione senza monopolio');
      await expect(menu).toContainText('CC Edition');
      await expectNoHorizonalOverflow(host.page, 'menu mobile (CC)');
      await closeMenu(host.page);

      // -------------------- Bottone principale raggiungibile --------------------
      const initialGame = latestGame([host.socket, guest.socket])!;
      const hostId = playerIdByName(initialGame, host.name);
      await playGameWithBot([host, guest], {
        maxActions: 80,
        onPurchase: () => 'decline',
        stopWhen: ({ game }) =>
          game?.phase === 'awaiting_roll' && game.activePlayerId === hostId,
      });

      const hostTurnGame = latestGame([host.socket, guest.socket])!;
      expect(hostTurnGame.activePlayerId).toBe(hostId);
      expect(hostTurnGame.phase).toBe('awaiting_roll');
      await waitForPresentationIdle(host.page);

      const primaryBtn = host.page.locator('.hud-dock-wrap button.dock-primary');
      await expect(primaryBtn).toBeVisible();
      await expect(primaryBtn).toBeEnabled();
      const primaryBox = await primaryBtn.boundingBox();
      expect(primaryBox).not.toBeNull();
      expect(primaryBox!.x).toBeGreaterThanOrEqual(0);
      expect(primaryBox!.x + primaryBox!.width).toBeLessThanOrEqual(MOBILE.width + 1);
      expect(primaryBox!.y).toBeGreaterThanOrEqual(0);
      expect(primaryBox!.y + primaryBox!.height).toBeLessThanOrEqual(MOBILE.height + 1);

      // Il bottone è cliccabile e produce un tiro valido.
      const seqBefore = hostTurnGame.seq;
      const hostUpdatesBefore = host.socket.gameUpdates.length;
      await primaryBtn.click();
      await expect
        .poll(() => host.socket.gameUpdates.length > hostUpdatesBefore, { timeout: 20_000 })
        .toBe(true);
      await waitForGame([host.socket, guest.socket], (g) => g.seq > seqBefore);
      const rolls = eventsOfType([host.socket], 'DiceRolled').filter((e) => e.seq > seqBefore);
      expect(rolls.length).toBeGreaterThanOrEqual(1);
      expect(rolls[0]!.playerId).toBe(hostId);

      // Dopo l'azione l'HUD mobile resta senza overflow e non ci sono modali di gioco.
      await expectNoHorizonalOverflow(host.page, 'HUD mobile dopo il tiro (CC)');
      await expect(host.page.locator('[role="dialog"]')).toHaveCount(0);

      // L'ospite desktop vede lo stato aggiornato.
      const guestLatest = latestGame([guest.socket])!;
      expect(guestLatest.seq).toBe(latestGame([host.socket])!.seq);
      expect(guestLatest.themeId).toBe('cc');
      await expectHudToMatch(guest.page, guestLatest);

      expectNoErrors(host.diagnostics, guest.diagnostics);
    } finally {
      await guest.close();
      await host.close();
    }
  });
});
