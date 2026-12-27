import { test, expect } from '@playwright/test';
import {
  createRoomAsHost, expectNoErrors, joinRoomViaInvite, latestGame, openMenu, openPlayer, playGameWithBot,
  startGameFromLobby,
} from './helpers';

test('una persona gioca contro due bot, con un limite di turni', async ({ browser }, info) => {
  const alice = await openPlayer(browser, 'Alice');
  try {
    await createRoomAsHost(alice, { startingCash: 1500 });
    await expect(alice.page.getByRole('button', { name: 'Avvia partita' })).toBeDisabled();
    await alice.page.getByRole('button', { name: 'Aggiungi un bot' }).click();
    await expect(alice.page.locator('.lobby-players li')).toHaveCount(2);
    await alice.page.getByRole('button', { name: 'Aggiungi un bot' }).click();
    await expect(alice.page.locator('.lobby-players li')).toHaveCount(3);
    await alice.page.locator('#lobby-duration').selectOption('t10');
    await expect(alice.page.getByText('Alla fine vince chi ha il patrimonio più alto.')).toBeVisible();
    await alice.page.screenshot({ path: info.outputPath('lobby.png'), fullPage: true });

    await startGameFromLobby(alice, [], 3);
    await expect(alice.page.locator('.hud-turn-pill__limit')).toContainText('1/30');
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
    await alice.page.getByRole('button', { name: 'Fai giocare un bot' }).click();
    await expect(alice.page.getByText('Offline: gioca un bot')).toBeVisible();
    await alice.page.getByRole('button', { name: 'Chiudi scheda giocatore' }).click();
    await playGameWithBot([alice], { maxActions: 60, maxIdleMs: 90_000, stopWhen: ({ game }) => (game?.turnNumber ?? 0) >= 4 });
    expect(latestGame([alice.socket])!.turnNumber).toBeGreaterThanOrEqual(4);
    expectNoErrors(alice.diagnostics);
  } finally {
    await alice.close();
    await bob.close().catch(() => undefined);
  }
});
