/**
 * Entry point del server Monopoly 3D (A5).
 * Contratto: docs/contracts/architecture.md §3.
 */
import 'dotenv/config';
import { buildServer } from './app.js';
import { tryRegisterAccounts } from './accounts.js';
import { DEFAULT_SESSION_SECRET, loadConfig } from './config.js';
import { describeError } from './util.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const server = await buildServer(config);
  const { app } = server;

  if (config.isProduction && config.sessionSecret === DEFAULT_SESSION_SECRET) {
    app.log.warn('SESSION_SECRET non impostata in produzione: viene usato il default di sviluppo');
  }

  // Modulo account (A10): caricato se presente, altrimenti modalità ospite.
  await tryRegisterAccounts(server);

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'Arresto del server');
    try {
      await server.close();
    } catch (err) {
      app.log.warn({ err: describeError(err) }, 'Errore durante l\'arresto del server');
    }
    process.exit(0);
  };
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  try {
    const address = await app.listen({ port: config.port, host: config.host });
    app.log.info(
      {
        address,
        publicUrl: config.publicUrl,
        dataDir: config.dataDir,
        webDist: config.webDist,
        authDevMode: config.authDevMode,
        accounts: config.databaseUrl ? 'configurati' : 'disabilitati',
      },
      'Monopoly 3D server in ascolto',
    );
  } catch (err) {
    app.log.error({ err: describeError(err) }, 'Avvio del server fallito');
    try {
      await server.close();
    } catch {
      // ignora
    }
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error('Avvio del server fallito:', describeError(err));
  process.exit(1);
});
