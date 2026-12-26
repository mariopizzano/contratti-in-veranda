import { test, expect } from '@playwright/test';
import { expectNoErrors, openPlayer } from './helpers';

// Pagina /account in modalità ospite con DB disabilitato (nessun DATABASE_URL sul server E2E).

test.describe('Pagina /account (modalità ospite, DB disabilitato)', () => {
  test('form magic link e Google visibili, validazione email, errore gestito senza DB e banner ?error', async ({
    browser,
  }) => {
    // Senza DATABASE_URL il server risponde 503 all'invio del magic link: il browser registra
    // il "Failed to load resource" di rete, atteso in questo scenario.
    const alice = await openPlayer(browser, 'Alice', {
      ignoreConsole: [/Failed to load resource: the server responded with a status of 503/],
    });

    try {
      const page = alice.page;
      const magicRequests: string[] = [];
      page.on('request', (req) => {
        if (req.url().includes('/api/auth/magic-link')) magicRequests.push(req.url());
      });

      await page.goto('/account', { waitUntil: 'domcontentloaded' });
      const identity = page.locator('.account-identity');
      await expect(identity).toBeVisible({ timeout: 20_000 });
      await expect(identity).toContainText('Modalità ospite');
      await expect(page.locator('.account-login')).toBeVisible();
      await expect(page.locator('#account-email')).toBeVisible();
      await expect(page.getByRole('button', { name: /Invia link di accesso/ })).toBeVisible();

      const googleLink = page.getByRole('link', { name: /Continua con Google/ });
      await expect(googleLink).toBeVisible();
      expect(await googleLink.getAttribute('href')).toBe('/api/auth/google');

      // Email non valida: validazione lato client, nessuna richiesta di rete.
      await page.locator('#account-email').fill('non-valida');
      await page.getByRole('button', { name: /Invia link di accesso/ }).click();
      const fieldError = page.locator('#account-email-error');
      await expect(fieldError).toBeVisible();
      await expect(fieldError).toContainText('indirizzo email valido');
      expect(magicRequests).toHaveLength(0);

      // Email valida: il server senza DATABASE_URL risponde con errore; la UI lo mostra senza crash.
      await page.locator('#account-email').fill('qa.e2e@example.test');
      await page.getByRole('button', { name: /Invia link di accesso/ }).click();
      const feedback = page.locator('.account-inline-msg');
      await expect(feedback).toBeVisible({ timeout: 20_000 });
      await expect(feedback).toHaveClass(/account-inline-msg--error/);
      const message = (await feedback.innerText()).trim();
      expect(message.length).toBeGreaterThan(5);
      expect(message).toMatch(/account|servizio|accesso/i);
      expect(magicRequests.length).toBeGreaterThanOrEqual(1);

      // La pagina resta funzionante e in modalità ospite.
      await expect(identity).toBeVisible();
      await expect(identity).toContainText('Modalità ospite');
      await expect(page.locator('#account-email')).toBeVisible();
      await expect(page.locator('#account-email')).toBeEnabled();

      // Banner gestito per redirect con ?error=invalid_token.
      await page.goto('/account?error=invalid_token', { waitUntil: 'domcontentloaded' });
      const notice = page.locator('.account-notice');
      await expect(notice).toBeVisible({ timeout: 20_000 });
      await expect(notice).toContainText(/link di accesso non è valido/i);
      await expect(page.locator('.account-identity')).toContainText('Modalità ospite');

      expectNoErrors(alice.diagnostics);
    } finally {
      await alice.close();
    }
  });
});
