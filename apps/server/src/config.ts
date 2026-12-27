import fs from 'node:fs';
import path from 'node:path';
import { defaultEngine, type GameEngineApi } from './engine.js';
import { realScheduler, type TimerScheduler } from './timers.js';

export const DEFAULT_SESSION_SECRET = 'monopoly-3d-dev-secret-change-in-production';
export const DEFAULT_PUBLIC_URL_DEV = 'http://localhost:5173';
export const DEFAULT_PUBLIC_URL_PROD = 'https://game.example.com';
export const DEFAULT_DATA_DIR = 'apps/server/data';
export const DEFAULT_WEB_DIST = 'apps/web/dist';

/** Sotto questa lunghezza l'integrazione con il portale resta spenta. */
export const MIN_PORTAL_SECRET_LENGTH = 32;
export const DEFAULT_PORTAL_ORIGIN = 'http://127.0.0.1:3005';

export interface ServerConfig {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  host: string;
  /** Directory dati (stanze SQLite). */
  dataDir: string;
  /** Directory della build web (null = file statici disabilitati). */
  webDist: string | null;
  sessionSecret: string;
  /** Segreto condiviso con la lobby del portale (null = integrazione spenta). */
  portalSecret: string | null;
  /** Indirizzo interno del portale, che tiene gli account. */
  portalOrigin: string;
  publicUrl: string;
  authDevMode: boolean;
  trustProxy: boolean;
  databaseUrl: string | undefined;
  logLevel: string;
  logger: boolean;
  /** Abilita `POST /api/debug/room/:code/dice` (solo host) per forzare il prossimo tiro. */
  debugDice: boolean;
  /** Clock iniettabile (default Date.now). */
  now: () => number;
  /** Scheduler dei timer di gioco iniettabile (default setTimeout reale). */
  scheduler: TimerScheduler;
  /** Motore di gioco (default @monopoly/game-engine). */
  engine: GameEngineApi;
}

export type ServerConfigOverrides = Partial<Omit<ServerConfig, 'engine'>> & {
  engine?: GameEngineApi;
};

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'off') return false;
  return fallback;
}

function parsePort(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) return fallback;
  return parsed;
}

function resolvePath(value: string | undefined, fallback: string): string {
  const raw = value !== undefined && value.trim() !== '' ? value.trim() : fallback;
  return path.resolve(process.cwd(), raw);
}

/** Legge la configurazione dalle variabili d'ambiente, con i default di sviluppo del contratto. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const nodeEnv = env.NODE_ENV?.trim() || 'development';
  const isProduction = nodeEnv === 'production';
  const hasWebDistEnv = env.WEB_DIST !== undefined && env.WEB_DIST.trim() !== '';
  const webDistResolved = resolvePath(env.WEB_DIST, DEFAULT_WEB_DIST);

  return {
    nodeEnv,
    isProduction,
    port: parsePort(env.PORT, 3000),
    host: env.HOST?.trim() || '0.0.0.0',
    dataDir: resolvePath(env.DATA_DIR, DEFAULT_DATA_DIR),
    webDist: hasWebDistEnv || fs.existsSync(webDistResolved) ? webDistResolved : null,
    sessionSecret: env.SESSION_SECRET?.trim() || DEFAULT_SESSION_SECRET,
    portalSecret: env.PORTAL_SECRET?.trim() || null,
    portalOrigin: env.PORTAL_ORIGIN?.trim().replace(/\/+$/, '') || DEFAULT_PORTAL_ORIGIN,
    publicUrl:
      env.PUBLIC_URL?.trim() || (isProduction ? DEFAULT_PUBLIC_URL_PROD : DEFAULT_PUBLIC_URL_DEV),
    authDevMode: parseBool(env.AUTH_DEV_MODE, !isProduction),
    trustProxy: parseBool(env.TRUST_PROXY, isProduction),
    databaseUrl: env.DATABASE_URL?.trim() || undefined,
    logLevel: env.LOG_LEVEL?.trim() || 'info',
    logger: true,
    debugDice: parseBool(env.DEBUG_DICE, false),
    now: () => Date.now(),
    scheduler: realScheduler,
    engine: defaultEngine,
  };
}

/** Segreto del portale se utilizzabile, altrimenti null (integrazione spenta). */
export function activePortalSecret(config: Pick<ServerConfig, 'portalSecret'>): string | null {
  const secret = config.portalSecret;
  return secret && secret.length >= MIN_PORTAL_SECRET_LENGTH ? secret : null;
}

/** Unisce i default (env) con gli override espliciti (usato da buildServer e dai test). */
export function resolveConfig(overrides: ServerConfigOverrides = {}, env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const base = loadConfig(env);
  const nodeEnv = overrides.nodeEnv ?? base.nodeEnv;
  const isProduction =
    overrides.isProduction !== undefined
      ? overrides.isProduction
      : overrides.nodeEnv !== undefined
        ? nodeEnv === 'production'
        : base.isProduction;

  return {
    ...base,
    ...overrides,
    nodeEnv,
    isProduction,
    dataDir: overrides.dataDir ? path.resolve(overrides.dataDir) : base.dataDir,
    webDist: overrides.webDist === undefined ? base.webDist : overrides.webDist === null ? null : path.resolve(overrides.webDist),
  };
}
