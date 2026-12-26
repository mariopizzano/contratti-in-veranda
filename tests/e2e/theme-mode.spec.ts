import { expect, test } from '@playwright/test';
import { createRoomAsHost, joinRoomViaInvite, openMenu, openPlayer, startGameFromLobby } from './helpers';

const pageColor = 'getComputedStyle(document.body).backgroundColor';
const LIGHT = 'rgb(246, 239, 228)';
const DARK = 'rgb(27, 21, 18)';

test('aspetto: segue il dispositivo, si forza dal menu e resta dopo la ricarica', async ({ browser }) => {
  const alice = await openPlayer(browser, 'Alice');
  const bob = await openPlayer(browser, 'Bob');
  await alice.page.emulateMedia({ colorScheme: 'dark' });
  await alice.page.goto('/');
  expect(await alice.page.evaluate(pageColor)).toBe(DARK);
  await alice.page.emulateMedia({ colorScheme: 'light' });
  expect(await alice.page.evaluate(pageColor)).toBe(LIGHT);

  const code = await createRoomAsHost(alice);
  await joinRoomViaInvite(bob, code);
  await startGameFromLobby(alice, [bob]);
  await openMenu(alice.page);
  const group = alice.page.getByRole('group', { name: 'Aspetto' });
  await expect(group.getByRole('button', { name: 'Automatico' })).toHaveAttribute('aria-pressed', 'true');
  await group.getByRole('button', { name: 'Scuro' }).click();
  expect(await alice.page.evaluate(pageColor)).toBe(DARK);
  await alice.page.reload();
  await expect(alice.page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await alice.page.evaluate(pageColor)).toBe(DARK);
});

test('scheda rapida: il clic su una casella la apre senza cambiare camera, Esc la chiude', async ({ browser }) => {
  const alice = await openPlayer(browser, 'Alice', { viewport: { width: 1440, height: 900 } });
  const bob = await openPlayer(browser, 'Bob');
  const code = await createRoomAsHost(alice);
  await joinRoomViaInvite(bob, code);
  await startGameFromLobby(alice, [bob]);
  const card = alice.page.locator('.space-card');
  // Centro della casella 8 (Viale Monterosa) nella panoramica a 1440×900.
  await expect(async () => {
    if ((await card.count()) === 0) await alice.page.mouse.click(495, 735);
    await expect(card).toContainText('Viale Monterosa', { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await expect(card).toContainText('€ 100');
  await expect(alice.page.getByRole('button', { name: 'Camera: Panoramica' })).toBeVisible();
  await alice.page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
});
