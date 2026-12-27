import { test, expect } from '@playwright/test';
import {
  createRoomAsHost, expectNoErrors, joinRoomViaInvite, latestGame, openMenu, openPlayer, playGameWithBot,
  startGameFromLobby,
} from './helpers';

test('una persona gioca contro due bot', async ({ browser }, info) => {
  const alice = await openPlayer(browser, 'Alice');
  try {
    await createRoomAsHost(alice, { startingCash: 1500 });
    await expect(alice.page.getByRole('button', { name: 'Avvia partita' })).toBeDisabled();
    await alice.page.getByRole('button', { name: 'Aggiungi un bot' }).click();
    await expect(alice.page.locator('.lobby-players li')).toHaveCount(2);
    await alice.page.getByRole('button', { name: 'Aggiungi un bot' }).click();
    await expect(alice.page.locator('.lobby-players li')).toHaveCount(3);
    await alice.page.screenshot({ path: info.outputPath('lobby.png'), fullPage: true });

    // Può iniziare un bot, che muove subito: qui non si aspetta lo stato iniziale fermo.
    await alice.page.getByRole('button', { name: 'Avvia partita' }).click();
    await expect(alice.page.locator('.hud-strip .hud-player')).toHaveCount(3);
    await expect(alice.page.locator('.app-stage canvas').first()).toBeVisible({ timeout: 30_000 });
    // Al quarto turno, con tre giocatori entrambi i bot hanno mosso da soli.
    await playGameWithBot([alice], { maxActions: 60, maxIdleMs: 90_000, stopWhen: ({ game }) => (game?.turnNumber ?? 0) >= 4 });
    expect(latestGame([alice.socket])!.turnNumber).toBeGreaterThanOrEqual(4);
    await alice.page.screenshot({ path: info.outputPath('partita.png') });
    expectNoErrors(alice.diagnostics);
  } finally {
    await alice.close();
  }
});

test('un bot sostituisce chi si disconnette; reazioni e loro spegnimento', async ({ browser }, info) => {
  const alice = await openPlayer(browser, 'Alice');
  const bob = await openPlayer(browser, 'Bob');
  try {
    const code = await createRoomAsHost(alice, { startingCash: 1500 });
    await joinRoomViaInvite(bob, code);
    await startGameFromLobby(alice, [bob]);

    await alice.page.getByRole('button', { name: 'Reazioni' }).click();
    await alice.page.screenshot({ path: info.outputPath('reazioni.png') });
    await alice.page.getByRole('button', { name: 'Fai cadere la pedina di Bob' }).click();
    await expect(bob.page.getByText('Alice fa cadere la pedina di Bob')).toBeVisible();
    await bob.page.waitForTimeout(350);
    await bob.page.screenshot({ path: info.outputPath('dispetto.png') });
    await expect(bob.page.getByText('Alice fa cadere la pedina di Bob')).toBeHidden();

    await openMenu(bob.page);
    await bob.page.getByRole('switch', { name: 'Reazioni e dispetti' }).click();
    await bob.page.getByRole('button', { name: 'Torna al gioco' }).click();
    await expect(bob.page.getByRole('button', { name: 'Reazioni' })).toHaveCount(0);

    await bob.close();
    await alice.page.locator('.hud-rail-card').filter({ hasText: 'Bob' }).getByRole('button').click();
    // Se tocca a Bob lo stesso comando compare anche nella barra in basso.
    await alice.page.locator('.player-sheet').getByRole('button', { name: 'Fai giocare un bot' }).click();
    await expect(alice.page.locator('.hud-rail-card').filter({ hasText: 'Bob' }).getByTitle('Gioca un bot')).toBeVisible();
    // Se il bot muove subito la scheda si è già chiusa da sola.
    await alice.page.keyboard.press('Escape');
    await expect(alice.page.locator('.player-sheet')).toHaveCount(0);
    await playGameWithBot([alice], { maxActions: 60, maxIdleMs: 90_000, stopWhen: ({ game }) => (game?.turnNumber ?? 0) >= 4 });
    expect(latestGame([alice.socket])!.turnNumber).toBeGreaterThanOrEqual(4);
    expectNoErrors(alice.diagnostics);
  } finally {
    await alice.close();
    await bob.close().catch(() => undefined);
  }
});
