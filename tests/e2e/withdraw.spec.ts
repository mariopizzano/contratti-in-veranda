import { test, expect } from '@playwright/test';
import {
  createRoomAsHost, expectNoErrors, joinRoomViaInvite, latestGame, openMenu, openPlayer, startGameFromLobby, waitForPresentationIdle,
} from './helpers';

test('l\'host espelle un giocatore collegato, poi un ritiro chiude la partita', async ({ browser }, info) => {
  const players = [
    await openPlayer(browser, 'Alice'),
    await openPlayer(browser, 'Bob'),
    await openPlayer(browser, 'Carla'),
  ];
  try {
    const code = await createRoomAsHost(players[0]!, { startingCash: 1500 });
    await joinRoomViaInvite(players[1]!, code);
    await joinRoomViaInvite(players[2]!, code);
    await startGameFromLobby(players[0]!, players.slice(1));
    const [host, other, gone] = players as [(typeof players)[number], (typeof players)[number], (typeof players)[number]];
    for (const p of players) await waitForPresentationIdle(p.page);

    // Il comando sta nella scheda del giocatore e lo vede solo l'host.
    const label = `Espelli ${gone.name}`;
    const openSheet = (p: typeof host) =>
      p.page.locator('.hud-rail-card').filter({ hasText: gone.name }).getByRole('button').click();
    await openSheet(other);
    await expect(other.page.getByRole('button', { name: 'Proponi uno scambio' })).toBeVisible();
    await expect(other.page.getByRole('button', { name: label })).toHaveCount(0);
    await other.page.getByRole('button', { name: 'Chiudi scheda giocatore' }).click();
    await openSheet(host);
    await host.page.screenshot({ path: info.outputPath('scheda.png') });
    await host.page.getByRole('button', { name: label }).click();
    await host.page.setViewportSize({ width: 390, height: 844 });
    await host.page.waitForTimeout(800);
    await host.page.screenshot({ path: info.outputPath('conferma-mobile.png') });
    await host.page.getByRole('button', { name: 'Conferma', exact: true }).click();

    await expect(gone.page.getByText('L\'host ti ha espulso dalla partita.')).toBeVisible();
    await expect(gone.page.locator('#create-name')).toBeVisible();
    await gone.page.screenshot({ path: info.outputPath('espulso.png') });
    await waitForPresentationIdle(host.page);
    await waitForPresentationIdle(other.page);
    const after = latestGame([host.socket, other.socket])!;
    expect(after.phase).toBe('awaiting_roll');
    expect(after.players.find((p) => p.name === gone.name)!.bankrupt).toBe(true);

    await openMenu(other.page);
    await other.page.getByRole('button', { name: 'Ritirati' }).click();
    const yes = other.page.getByRole('button', { name: 'Sì, mi ritiro' });
    await yes.scrollIntoViewIfNeeded();
    await other.page.screenshot({ path: info.outputPath('ritiro.png') });
    await yes.click();
    await expect(host.page.getByText(`Vincitore: ${host.name}`)).toBeVisible();
    await expect(other.page.getByText(`Vincitore: ${host.name}`)).toBeVisible();
    expectNoErrors(players.map((p) => p.diagnostics));
  } finally {
    for (const p of players) await p.close();
  }
});
