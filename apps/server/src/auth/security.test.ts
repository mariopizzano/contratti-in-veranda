import { describe, expect, it } from 'vitest';
import {
  GOOGLE_AUTH_ENDPOINT,
  MAGIC_LINK_RATE_LIMIT,
  OAUTH_STATE_COOKIE,
  OAUTH_STATE_TTL_MS,
  SlidingWindowRateLimiter,
  buildGoogleAuthUrl,
  parseGoogleProfile,
  readGoogleConfig,
  signOAuthState,
  verifyOAuthState,
} from './security.js';
import { buildMagicLinkEmail, escapeHtml, readSmtpConfig } from './email.js';

const SECRET = 'segreto-di-test';
const NOW = 1_700_000_000_000;

describe('SlidingWindowRateLimiter', () => {
  it('consente 3 richieste nella finestra e blocca la quarta con retry-after', () => {
    const limiter = new SlidingWindowRateLimiter(3, 60_000);
    expect(limiter.consume('ip:1', 0)).toEqual({ allowed: true, remaining: 2, retryAfterSeconds: 0 });
    expect(limiter.consume('ip:1', 10_000)).toEqual({ allowed: true, remaining: 1, retryAfterSeconds: 0 });
    expect(limiter.consume('ip:1', 20_000)).toEqual({ allowed: true, remaining: 0, retryAfterSeconds: 0 });
    const blocked = limiter.consume('ip:1', 30_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBe(30);
    // un tentativo bloccato non estende la finestra
    expect(limiter.count('ip:1', 30_000)).toBe(3);
  });

  it('la finestra scorre: dopo la scadenza del tentativo più vecchio si può riprovare', () => {
    const limiter = new SlidingWindowRateLimiter(3, 60_000);
    limiter.consume('k', 0);
    limiter.consume('k', 10_000);
    limiter.consume('k', 20_000);
    expect(limiter.consume('k', 30_000).allowed).toBe(false);
    // a t=60_000 il tentativo a t=0 è fuori finestra (strict > cutoff)
    const after = limiter.consume('k', 60_000);
    expect(after.allowed).toBe(true);
    expect(limiter.count('k', 60_000)).toBe(3);
    expect(limiter.consume('k', 60_001).allowed).toBe(false);
  });

  it('chiavi diverse sono indipendenti', () => {
    const limiter = new SlidingWindowRateLimiter(3, 60_000);
    limiter.consume('ip:a', NOW);
    limiter.consume('ip:a', NOW);
    limiter.consume('ip:a', NOW);
    expect(limiter.consume('ip:a', NOW).allowed).toBe(false);
    expect(limiter.consume('ip:b', NOW).allowed).toBe(true);
    expect(limiter.consume('email:a@example.com', NOW).allowed).toBe(true);
  });

  it('limita il numero di chiavi in memoria (potatura)', () => {
    const limiter = new SlidingWindowRateLimiter(2, 60_000, 3);
    limiter.consume('k1', 0);
    limiter.consume('k2', 1);
    limiter.consume('k3', 2);
    limiter.consume('k4', 3);
    expect(limiter.count('k1', 3)).toBe(0);
    expect(limiter.count('k2', 3)).toBe(1);
    expect(limiter.count('k4', 3)).toBe(1);
  });

  it('reset svuota lo stato e i parametri non validi lanciano', () => {
    const limiter = new SlidingWindowRateLimiter(3, 60_000);
    limiter.consume('k', 0);
    limiter.reset();
    expect(limiter.count('k', 0)).toBe(0);
    expect(() => new SlidingWindowRateLimiter(0, 1000)).toThrow();
    expect(() => new SlidingWindowRateLimiter(3, 0)).toThrow();
    expect(MAGIC_LINK_RATE_LIMIT).toBe(3);
    expect(OAUTH_STATE_COOKIE).toBe('mono_oauth_state');
  });
});

describe('state OAuth firmato', () => {
  const nonce = 'nonce-1234567890';
  const state = signOAuthState(SECRET, NOW, nonce);

  it('verifica correttamente state e cookie combacianti', () => {
    expect(verifyOAuthState(SECRET, state, state, NOW)).toBe(true);
    expect(verifyOAuthState(SECRET, state, state, NOW + OAUTH_STATE_TTL_MS)).toBe(true);
    expect(verifyOAuthState(SECRET, state, state, NOW + 60_000)).toBe(true);
  });

  it('rifiuta state scaduto, futuro o con cookie diverso', () => {
    expect(verifyOAuthState(SECRET, state, state, NOW + OAUTH_STATE_TTL_MS + 1)).toBe(false);
    expect(verifyOAuthState(SECRET, state, state, NOW - 61_000)).toBe(false);
    expect(verifyOAuthState(SECRET, state, 'altro-state', NOW)).toBe(false);
    expect(verifyOAuthState(SECRET, state, '', NOW)).toBe(false);
    expect(verifyOAuthState(SECRET, '', state, NOW)).toBe(false);
    expect(verifyOAuthState(SECRET, null, state, NOW)).toBe(false);
  });

  it('rifiuta segreto errato, firma manomessa o payload alterato', () => {
    expect(verifyOAuthState('altro-segreto', state, state, NOW)).toBe(false);
    const [payload, signature] = state.split('.') as [string, string];
    const tamperedSig = `${payload}.${signature.slice(0, -2)}${signature.endsWith('A') ? 'BB' : 'AA'}`;
    expect(verifyOAuthState(SECRET, tamperedSig, tamperedSig, NOW)).toBe(false);
    const otherState = signOAuthState(SECRET, NOW + 1, nonce);
    expect(verifyOAuthState(SECRET, otherState, otherState, NOW + 1000)).toBe(true);
    const swapped = `${otherState}.${signature}`;
    expect(verifyOAuthState(SECRET, swapped, swapped, NOW)).toBe(false);
    expect(verifyOAuthState(SECRET, 'non-firmato', 'non-firmato', NOW)).toBe(false);
  });

  it('genera state casuali diversi a ogni chiamata', () => {
    const a = signOAuthState(SECRET, NOW);
    const b = signOAuthState(SECRET, NOW);
    expect(a).not.toBe(b);
    expect(verifyOAuthState(SECRET, a, a, NOW)).toBe(true);
    expect(verifyOAuthState(SECRET, b, b, NOW)).toBe(true);
  });
});

describe('Google OAuth: configurazione e URL', () => {
  it('readGoogleConfig richiede entrambi i valori', () => {
    expect(readGoogleConfig({})).toBeNull();
    expect(readGoogleConfig({ GOOGLE_CLIENT_ID: 'id' })).toBeNull();
    expect(readGoogleConfig({ GOOGLE_CLIENT_SECRET: 'secret' })).toBeNull();
    expect(readGoogleConfig({ GOOGLE_CLIENT_ID: ' ', GOOGLE_CLIENT_SECRET: 's' })).toBeNull();
    expect(readGoogleConfig({ GOOGLE_CLIENT_ID: ' id ', GOOGLE_CLIENT_SECRET: ' sec ' })).toEqual({
      clientId: 'id',
      clientSecret: 'sec',
    });
  });

  it('buildGoogleAuthUrl imposta tutti i parametri richiesti', () => {
    const url = new URL(
      buildGoogleAuthUrl({
        clientId: 'client-123',
        redirectUri: 'https://monopoly.example/api/auth/google/callback',
        state: 'state-xyz',
      }),
    );
    expect(`${url.origin}${url.pathname}`).toBe(GOOGLE_AUTH_ENDPOINT);
    expect(url.searchParams.get('client_id')).toBe('client-123');
    expect(url.searchParams.get('redirect_uri')).toBe('https://monopoly.example/api/auth/google/callback');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe('openid email profile');
    expect(url.searchParams.get('state')).toBe('state-xyz');
  });

  it('parseGoogleProfile valida e normalizza il profilo userinfo', () => {
    expect(
      parseGoogleProfile({
        sub: ' 1234567890 ',
        email: 'Mario@Example.com',
        email_verified: true,
        name: '  Mario   Rossi  ',
        picture: 'https://lh3.googleusercontent.com/a/foto',
      }),
    ).toEqual({
      sub: '1234567890',
      email: 'mario@example.com',
      name: 'Mario Rossi',
      avatarUrl: 'https://lh3.googleusercontent.com/a/foto',
    });

    // senza email_verified (fake/test) accetta; senza nome/immagine → null
    expect(parseGoogleProfile({ sub: 's1', email: 'a@example.com' })).toEqual({
      sub: 's1',
      email: 'a@example.com',
      name: null,
      avatarUrl: null,
    });
  });

  it('parseGoogleProfile rifiuta profili incompleti o non verificati', () => {
    expect(parseGoogleProfile(null)).toBeNull();
    expect(parseGoogleProfile('x')).toBeNull();
    expect(parseGoogleProfile({ sub: '', email: 'a@example.com' })).toBeNull();
    expect(parseGoogleProfile({ sub: 's', email: 'non-valida' })).toBeNull();
    expect(parseGoogleProfile({ sub: 's', email: 'a@example.com', email_verified: false })).toBeNull();
    expect(parseGoogleProfile({ sub: 's'.repeat(256), email: 'a@example.com' })).toBeNull();
    // immagine non http(s) scartata, nome ripulito dai caratteri di controllo
    expect(
      parseGoogleProfile({
        sub: 's',
        email: 'a@example.com',
        name: 'A\u0000lice\nRossi',
        picture: 'javascript:alert(1)',
      }),
    ).toEqual({ sub: 's', email: 'a@example.com', name: 'A lice Rossi', avatarUrl: null });
  });
});

describe('SMTP ed email magic link', () => {
  it('readSmtpConfig richiede host e mittente', () => {
    expect(readSmtpConfig({})).toBeNull();
    expect(readSmtpConfig({ SMTP_HOST: 'smtp.example.org' })).toBeNull();
    expect(readSmtpConfig({ SMTP_FROM: 'Monopoly <a@b.c>' })).toBeNull();
    expect(
      readSmtpConfig({ SMTP_HOST: 'smtp.example.org', SMTP_FROM: 'Monopoly <a@b.c>' }),
    ).toEqual({ host: 'smtp.example.org', port: 587, secure: false, from: 'Monopoly <a@b.c>' });
  });

  it('readSmtpConfig gestisce porta, TLS implicito e credenziali opzionali', () => {
    expect(
      readSmtpConfig({
        SMTP_HOST: 'smtp.example.org',
        SMTP_PORT: '465',
        SMTP_FROM: 'a@b.c',
        SMTP_USER: 'utente',
        SMTP_PASS: 'password',
      }),
    ).toEqual({
      host: 'smtp.example.org',
      port: 465,
      secure: true,
      from: 'a@b.c',
      user: 'utente',
      pass: 'password',
    });
    // utente senza password → nessuna auth
    const noPass = readSmtpConfig({
      SMTP_HOST: 'smtp.example.org',
      SMTP_PORT: '587',
      SMTP_FROM: 'a@b.c',
      SMTP_USER: 'utente',
    });
    expect(noPass).toEqual({ host: 'smtp.example.org', port: 587, secure: false, from: 'a@b.c' });
    const noUser = readSmtpConfig({
      SMTP_HOST: 'smtp.example.org',
      SMTP_PORT: '587',
      SMTP_FROM: 'a@b.c',
      SMTP_PASS: 'password',
    });
    expect(noUser).not.toHaveProperty('pass');
    expect(readSmtpConfig({ SMTP_HOST: 'h', SMTP_PORT: 'abc', SMTP_FROM: 'a@b.c' })).toBeNull();
    expect(readSmtpConfig({ SMTP_HOST: 'h', SMTP_PORT: '70000', SMTP_FROM: 'a@b.c' })).toBeNull();
  });

  it('buildMagicLinkEmail include link, scadenza e HTML escapato', () => {
    const link = 'https://monopoly.example/api/auth/magic-link/verify?token=abc';
    const mail = buildMagicLinkEmail({ to: 'mario@example.com', link, expiresMinutes: 15 });
    expect(mail.subject).toContain('Monopoly 3D');
    expect(mail.text).toContain(link);
    expect(mail.text).toContain('15 minuti');
    expect(mail.text).toContain('una sola volta');
    expect(mail.html).toContain(escapeHtml(link));
    expect(mail.html).toContain('15 minuti');

    const evil = buildMagicLinkEmail({
      to: 'x@example.com',
      link: 'https://example.com/?q="><script>alert(1)</script>',
      expiresMinutes: 15,
    });
    expect(evil.html).not.toContain('<script>');
    expect(evil.html).toContain('&lt;script&gt;');
    expect(escapeHtml(`<a href="x">'&`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  });
});
