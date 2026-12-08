import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';

// Load .env here rather than with node's --env-file flag: in --watch mode that
// flag makes node watch the whole project folder, so database writes under
// .data/ would restart the server in a loop. Config is read below, after this.
try {
  process.loadEnvFile('.env');
} catch (err) {
  if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
}

const config = loadConfig();
const { app, database, close } = await buildApp(config);

try {
  await app.listen({ port: config.port, host: config.host });
  console.log(
    `[stare-off] server on http://${config.host}:${config.port} · db: ${database.kind}` +
      (config.isProd ? '' : ` · web app: ${config.appOrigin}`),
  );
} catch (err) {
  console.error(err);
  await close();
  process.exit(1);
}

let shuttingDown = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[stare-off] ${signal} received, shutting down`);
    void close().finally(() => process.exit(0));
  });
}
