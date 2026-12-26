import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { AccountInfo, SessionInfo } from '@monopoly/protocol';

/* Store finto: evita socket/rete e permette di pilotare `session` in SSR. */
const harness = vi.hoisted(() => {
  const state = {
    session: null as SessionInfo | null,
    connection: 'connected' as 'offline' | 'connecting' | 'connected' | 'reconnecting',
    connect: () => undefined as void,
    refreshSession: async (): Promise<void> => undefined,
  };
  return { state };
});

vi.mock('../../store/gameStore', () => {
  type State = typeof harness.state;
  const useGameStore = (selector?: (s: State) => unknown): unknown =>
    selector ? selector(harness.state) : harness.state;
  const store = Object.assign(useGameStore, {
    getState: () => harness.state,
    setState: (patch: Partial<State>) => {
      Object.assign(harness.state, patch);
    },
  });
  return { useGameStore: store };
});

import { AccountPage } from './index';

const guestSession: SessionInfo = {
  playerId: '12345678-aaaa-bbbb-cccc-1234567890ab',
  name: 'Giocatore ABCD',
  account: null,
};

const account: AccountInfo = {
  id: 'acc-1',
  email: 'mario@example.com',
  displayName: 'Mario',
  avatarUrl: null,
  provider: 'google',
};

function renderAt(url: string, session: SessionInfo | null): string {
  harness.state.session = session;
  harness.state.connection = 'connected';
  return renderToString(
    <MemoryRouter initialEntries={[url]}>
      <AccountPage />
    </MemoryRouter>,
  );
}

describe('AccountPage (smoke test SSR)', () => {
  beforeEach(() => {
    harness.state.session = null;
    harness.state.connection = 'connected';
  });

  it('ospite: mostra sessione, form magic link e pulsante Google', () => {
    const html = renderAt('/account', guestSession);
    expect(html).toContain('Account &amp; Storico');
    expect(html).toContain('Giocatore ABCD');
    expect(html).toContain('12345678');
    expect(html).toContain('Modalità ospite');
    expect(html).toContain('Collega il tuo storico');
    // form accessibile: label associata all'input
    expect(html).toContain('for="account-email"');
    expect(html).toContain('id="account-email"');
    expect(html).toContain('type="email"');
    expect(html).toContain('Invia link di accesso');
    // link Google e ritorno al gioco
    expect(html).toContain('href="/api/auth/google"');
    expect(html).toContain('Continua con Google');
    expect(html).toContain('Torna al gioco');
    expect(html).toContain('href="/"');
    // regione live per i messaggi
    expect(html).toContain('aria-live="polite"');
    // nessun dato account
    expect(html).not.toContain('Esci dall’account');
  });

  it('con account collegato: mostra dashboard statistiche, logout e nome/email', () => {
    const html = renderAt('/account', { ...guestSession, account });
    expect(html).toContain('Account collegato');
    expect(html).toContain('mario@example.com');
    expect(html).toContain('Le tue statistiche');
    expect(html).toContain('Caricamento delle statistiche');
    expect(html).toContain('Esci dall’account');
    expect(html).toContain('Aggiorna');
    // non mostra il form di login
    expect(html).not.toContain('Invia link di accesso');
    expect(html).not.toContain('Continua con Google');
  });

  it('parametro ?error=invalid_token: mostra il messaggio di errore', () => {
    const html = renderAt('/account?error=invalid_token', guestSession);
    expect(html).toContain('role="alert"');
    expect(html).toContain('non è valido oppure è già stato usato o è scaduto');
  });

  it('parametro ?error=oauth_failed: mostra il messaggio Google', () => {
    const html = renderAt('/account?error=oauth_failed', guestSession);
    expect(html).toContain('Accesso con Google non riuscito');
  });

  it('?linked=1 mentre la sessione si aggiorna: mostra stato di sincronizzazione accessibile', () => {
    const html = renderAt('/account?linked=1', guestSession);
    expect(html).toContain('Sincronizzazione della sessione');
    expect(html).toContain('role="status"');
    expect(html).not.toContain('Le tue statistiche');
  });

  it('?linked=1 con sessione già aggiornata: mostra dashboard', () => {
    const html = renderAt('/account?linked=1', { ...guestSession, account });
    expect(html).toContain('Account collegato');
    expect(html).toContain('Le tue statistiche');
  });

  it('senza sessione nello store: stato di sincronizzazione accessibile', () => {
    const html = renderAt('/account', null);
    expect(html).toContain('Sincronizzazione della sessione');
    expect(html).toContain('role="status"');
  });
});
