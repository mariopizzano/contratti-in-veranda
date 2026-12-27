import { test, expect } from '@playwright/test';
import {
  createRoomAsHost, expectNoErrors, joinRoomViaInvite, latestGame, openMenu, openPlayer, startGameFromLobby, waitForPresentationIdle,
} from './helpers';

test('chi resta continua senza il giocatore offline, poi un ritiro chiude la partita', async ({ browser }, info) => {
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
    const game = latestGame(players.map((p) => p.socket))!;
    const activeName = game.players.find((p) => p.id === game.activePlayerId)!.name;
    const gone = players.find((p) => p.name === activeName)!;
    const rest = players.filter((p) => p !== gone);
    for (const p of rest) await waitForPresentationIdle(p.page);

    // Se esce l'host, il ruolo passa a uno dei due rimasti: il comando compare a uno solo.
    await gone.close();
    const label = new RegExp(`Continua senza ${gone.name}`);
    const button = (p: (typeof rest)[number]) => p.page.locator('.hud-dock-wrap').getByRole('button', { name: label });
    await expect.poll(async () => (await button(rest[0]!).count()) + (await button(rest[1]!).count())).toBe(1);
    const host = (await button(rest[0]!).count()) ? rest[0]! : rest[1]!;
    const other = host === rest[0] ? rest[1]! : rest[0]!;
    await expect(button(host)).toBeDisabled();
    await host.page.screenshot({ path: info.outputPath('attesa.png') });
    await expect(button(host)).toBeEnabled({ timeout: 70_000 });
    await button(host).click();
    await host.page.screenshot({ path: info.outputPath('conferma.png') });
    await host.page.setViewportSize({ width: 390, height: 844 });
    await host.page.waitForTimeout(800);
    await host.page.screenshot({ path: info.outputPath('conferma-mobile.png') });
    await host.page.getByRole('button', { name: 'Conferma', exact: true }).click();

    await waitForPresentationIdle(host.page);
    await waitForPresentationIdle(other.page);
    const after = latestGame(rest.map((p) => p.socket))!;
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
    expectNoErrors(rest.map((p) => p.diagnostics));
  } finally {
    for (const p of players) await p.close();
  }
});
