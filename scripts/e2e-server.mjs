// Server dedicato agli E2E: dati puliti in .e2e-data, porta 3111, modalità dev auth.
import { rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';

const port = process.env.E2E_PORT ?? '3111';
const dataDir = path.resolve('.e2e-data');
try {
  rmSync(dataDir, { recursive: true, force: true });
} catch {
  // ignora
}

const child = spawn(
  process.execPath,
  ['--import', 'tsx', 'apps/server/src/index.ts'],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: port,
      HOST: '127.0.0.1',
      DATA_DIR: dataDir,
      WEB_DIST: path.resolve('apps/web/dist'),
      PUBLIC_URL: `http://localhost:${port}`,
      AUTH_DEV_MODE: 'true',
      SESSION_SECRET: 'e2e-session-secret-non-usare-in-produzione-0123456789',
      TRUST_PROXY: 'false',
      LOG_LEVEL: process.env.E2E_LOG_LEVEL ?? 'warn',
    },
  },
);

const stop = (signal) => {
  if (!child.killed) child.kill(signal);
};
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
child.on('exit', (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});
