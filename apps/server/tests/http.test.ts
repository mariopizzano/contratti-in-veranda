import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { AccountInfo, SessionInfo } from '@monopoly/protocol';
import {
  DEFAULT_PUBLIC_URL_DEV,
  DEFAULT_PUBLIC_URL_PROD,
  DEFAULT_SESSION_SECRET,
  loadConfig,
} from '../src/config.js';
import { setAccountInfoResolver, setMatchRecorder } from '../src/hooks.js';
import { makeTempDir, removeDir, startTestServer, TestHttp } from './helpers.js';

afterEach(() => {
  setMatchRecorder(null);
  setAccountInfoResolver(null);
});

describe('configurazione da ambiente', () => {
  it('usa i default di sviluppo', () => {
    const config = loadConfig({});
    expect(config.port).toBe(3000);
    expect(config.host).toBe('0.0.0.0');
    expect(config.isProduction).toBe(false);
    expect(config.sessionSecret).toBe(DEFAULT_SESSION_SECRET);
    expect(config.publicUrl).toBe(DEFAULT_PUBLIC_URL_DEV);
    expect(config.authDevMode).toBe(true);
    expect(config.trustProxy).toBe(false);
    expect(config.dataDir).toMatch(/apps[\\/]server[\\/]data$/);
  });

  it('usa i default di produzione', () => {
    const config = loadConfig({ NODE_ENV: 'production' });
    expect(config.isProduction).toBe(true);
    expect(config.publicUrl).toBe(DEFAULT_PUBLIC_URL_PROD);
    expect(config.authDevMode).toBe(false);
    expect(config.trustProxy).toBe(true);
  });

  it('legge le variabili d\'ambiente esplicite', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      PORT: '8080',
      HOST: '127.0.0.1',
      SESSION_SECRET: 'super-segreto',
      PUBLIC_URL: 'https://example.test',
      AUTH_DEV_MODE: 'true',
      TRUST_PROXY: 'false',
      LOG_LEVEL: 'debug',
    });
    expect(config.port).toBe(8080);
    expect(config.host).toBe('127.0.0.1');
    expect(config.sessionSecret).toBe('super-segreto');
    expect(config.publicUrl).toBe('https://example.test');
    expect(config.authDevMode).toBe(true);
    expect(config.trustProxy).toBe(false);
    expect(config.logLevel).toBe('debug');
    expect(loadConfig({ PORT: 'non-un-numero' }).port).toBe(3000);
  });
});

describe('HTTP: health e sessione ospite', () => {
  it('GET /api/health risponde con ok, nome, versione, tempo e numero stanze', async () => {
    const ts = await startTestServer();
    try {
      const http = new TestHttp(ts.baseUrl);
      const res = await http.request('GET', '/api/health');
      expect(res.status).toBe(200);
      const body = res.json as Record<string, unknown>;
      expect(body.ok).toBe(true);
      expect(body.name).toBe('monopoly-3d');
      expect(typeof body.version).toBe('string');
      expect(typeof body.time).toBe('number');
      expect(body.rooms).toBe(0);
    } finally {
      await ts.close();
    }
  });

  it('GET /api/me crea una sessione ospite firmata con cookie HttpOnly SameSite=Lax', async () => {
    const ts = await startTestServer();
    try {
      const http = new TestHttp(ts.baseUrl);
      const res = await http.request('GET', '/api/me');
      expect(res.status).toBe(200);
      const info = res.json as SessionInfo;
      expect(info.playerId).toMatch(/^[0-9a-f-]{36}$/);
      expect(info.name).toMatch(/^Giocatore [A-Z2-9]{4}$/);
      expect(info.account).toBeNull();

      const cookie = http.lastSetCookie.find((c) => c.startsWith('mono_sid='));
      expect(cookie).toBeDefined();
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Lax');
      expect(cookie).toContain('Path=/');
      expect(cookie).not.toContain('Secure');

      // La sessione è stabile tra richieste successive e non viene re-issuata.
      const second = await http.request('GET', '/api/me');
      expect(second.status).toBe(200);
      expect(second.json).toEqual(info);
      expect(second.headers.getSetCookie().some((c) => c.startsWith('mono_sid='))).toBe(false);
    } finally {
      await ts.close();
    }
  });

  it('in produzione il cookie è Secure', async () => {
    const ts = await startTestServer({ isProduction: true, sessionSecret: 'prod-secret' });
    try {
      const http = new TestHttp(ts.baseUrl);
      const res = await http.request('GET', '/api/me');
      expect(res.status).toBe(200);
      const cookie = http.lastSetCookie.find((c) => c.startsWith('mono_sid='));
      expect(cookie).toBeDefined();
      expect(cookie).toContain('Secure');
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Lax');
    } finally {
      await ts.close();
    }
  });

  it('ignora un cookie manomesso o firmato con un altro segreto', async () => {
    const ts = await startTestServer();
    try {
      const http = new TestHttp(ts.baseUrl);
      const first = await http.me();
      const tampered = http.cookie.slice(0, -2) + (http.cookie.endsWith('AA') ? 'BB' : 'AA');

      const other = new TestHttp(ts.baseUrl);
      other.cookie = tampered;
      const res = await other.request('GET', '/api/me');
      expect(res.status).toBe(200);
      const info = res.json as SessionInfo;
      expect(info.playerId).not.toBe(first.playerId);
      expect(other.lastSetCookie.some((c) => c.startsWith('mono_sid='))).toBe(true);

      // Cookie valido per un server ma presentato a un server con segreto diverso.
      const ts2 = await startTestServer({ sessionSecret: 'altro-segreto' });
      try {
        const foreign = new TestHttp(ts2.baseUrl);
        foreign.cookie = http.cookie;
        const info2 = await foreign.me();
        expect(info2.playerId).not.toBe(first.playerId);
      } finally {
        await ts2.close();
      }
    } finally {
      await ts.close();
    }
  });

  it('PATCH /api/me aggiorna e sanitizza il nome della sessione', async () => {
    const ts = await startTestServer();
    try {
      const http = new TestHttp(ts.baseUrl);
      const me = await http.me();
      const res = await http.request('PATCH', '/api/me', { name: '  Mario   Rossi  ' });
      expect(res.status).toBe(200);
      const updated = res.json as SessionInfo;
      expect(updated.playerId).toBe(me.playerId);
      expect(updated.name).toBe('Mario Rossi');
      expect(http.cookie).toContain('mono_sid=');

      const after = await http.me();
      expect(after.name).toBe('Mario Rossi');
      expect(after.playerId).toBe(me.playerId);

      const xss = await http.request('PATCH', '/api/me', { name: '<b>Mario</b>' });
      expect(xss.status).toBe(200);
      expect((xss.json as SessionInfo).name).not.toMatch(/[<>]/);
    } finally {
      await ts.close();
    }
  });

  it('PATCH /api/me rifiuta nomi non validi con 400 INVALID_NAME', async () => {
    const ts = await startTestServer();
    try {
      const http = new TestHttp(ts.baseUrl);
      await http.me();
      const cookieBefore = http.cookie;

      for (const body of [{ name: 'A' }, { name: 'x'.repeat(21) }, { name: '   ' }, { name: 123 }, {}]) {
        const res = await http.request('PATCH', '/api/me', body);
        expect(res.status).toBe(400);
        const json = res.json as { ok: boolean; code: string };
        expect(json.ok).toBe(false);
        expect(json.code).toBe('INVALID_NAME');
      }
      expect(http.cookie).toBe(cookieBefore);
      expect((await http.me()).name).toMatch(/^Giocatore /);
    } finally {
      await ts.close();
    }
  });

  it('PATCH /api/me senza cookie crea una nuova sessione con il nome scelto', async () => {
    const ts = await startTestServer();
    try {
      const http = new TestHttp(ts.baseUrl);
      const res = await http.request('PATCH', '/api/me', { name: 'Giulia' });
      expect(res.status).toBe(200);
      const info = res.json as SessionInfo;
      expect(info.name).toBe('Giulia');
      expect(info.playerId).toMatch(/^[0-9a-f-]{36}$/);
      expect((await http.me()).name).toBe('Giulia');
    } finally {
      await ts.close();
    }
  });

  it('GET /api/me usa il risolutore account se registrato (hook A10)', async () => {
    const account: AccountInfo = {
      id: 'acc-1',
      email: 'mario@example.test',
      displayName: 'Mario',
      avatarUrl: null,
      provider: 'email',
    };
    setAccountInfoResolver(() => account);
    const ts = await startTestServer();
    try {
      const http = new TestHttp(ts.baseUrl);
      const info = await http.me();
      expect(info.account).toEqual(account);
    } finally {
      await ts.close();
    }
  });
});

describe('HTTP: payload massimo e rotte sconosciute', () => {
  it('rifiuta un body HTTP oltre 16 KB con 413 PAYLOAD_TOO_LARGE', async () => {
    const ts = await startTestServer();
    try {
      const http = new TestHttp(ts.baseUrl);
      const res = await http.request('PATCH', '/api/me', { name: 'a'.repeat(20 * 1024) });
      expect(res.status).toBe(413);
      const json = res.json as { ok: boolean; code: string };
      expect(json.ok).toBe(false);
      expect(json.code).toBe('PAYLOAD_TOO_LARGE');
    } finally {
      await ts.close();
    }
  });

  it('risponde 404 JSON per API sconosciute e quando i file statici non esistono', async () => {
    const ts = await startTestServer();
    try {
      const http = new TestHttp(ts.baseUrl);
      const api = await http.request('GET', '/api/inesistente');
      expect(api.status).toBe(404);
      expect((api.json as { code: string }).code).toBe('NOT_FOUND');

      const root = await http.request('GET', '/');
      expect(root.status).toBe(404);
      expect((root.json as { code: string }).code).toBe('NOT_FOUND');
    } finally {
      await ts.close();
    }
  });
});

describe('HTTP: file statici e fallback SPA', () => {
  it('serve la build web e fa fallback su index.html per le rotte non-API', async () => {
    const webDist = makeTempDir('monopoly-webdist-');
    fs.mkdirSync(path.join(webDist, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(webDist, 'index.html'), '<!doctype html><html><body>SPA MONOPOLY</body></html>');
    fs.writeFileSync(path.join(webDist, 'assets', 'app.js'), 'console.log("monopoly");');

    const ts = await startTestServer({ webDist });
    try {
      const http = new TestHttp(ts.baseUrl);

      const root = await http.request('GET', '/');
      expect(root.status).toBe(200);
      expect(root.text).toContain('SPA MONOPOLY');

      const route = await http.request('GET', '/r/ABCD23');
      expect(route.status).toBe(200);
      expect(route.headers.get('content-type')).toContain('text/html');
      expect(route.text).toContain('SPA MONOPOLY');

      const account = await http.request('GET', '/account?linked=1');
      expect(account.status).toBe(200);
      expect(account.text).toContain('SPA MONOPOLY');

      const asset = await http.request('GET', '/assets/app.js');
      expect(asset.status).toBe(200);
      expect(asset.text).toContain('monopoly');

      const missingAsset = await http.request('GET', '/assets/missing.js');
      expect(missingAsset.status).toBe(404);
      expect((missingAsset.json as { code: string }).code).toBe('NOT_FOUND');

      const missingApi = await http.request('GET', '/api/unknown');
      expect(missingApi.status).toBe(404);
      expect((missingApi.json as { code: string }).code).toBe('NOT_FOUND');

      const health = await http.request('GET', '/api/health');
      expect(health.status).toBe(200);
      expect((health.json as { ok: boolean }).ok).toBe(true);
    } finally {
      await ts.close();
      removeDir(webDist);
    }
  });
});
