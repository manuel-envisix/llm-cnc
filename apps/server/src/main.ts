import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createAppContext } from './context.ts';
import { seedDemo } from './demo-seed.ts';
import { createHardwareAdapterFactory, listPorts } from './hardware.ts';

const config = loadConfig();
const ctx = createAppContext(config, {
  prepareHardwareAdapter: createHardwareAdapterFactory,
  discoverSerialPorts: listPorts,
  // Hardware code is only loaded in hardware mode; simulation never opens a serial port.
  ...(config.machineMode === 'hardware'
    ? { createHardwareAdapter: await createHardwareAdapterFactory(config) }
    : {}),
});
const app = buildApp(ctx);
if (config.demoSeed) {
  const seed = await seedDemo(app.actions, ctx.store);
  app.log.info(seed, seed.seeded ? 'demo jobs seeded' : 'demo seed skipped');
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, 'shutting down');
  const forceExit = setTimeout(() => {
    app.log.error('graceful shutdown timed out');
    process.exit(1);
  }, 10_000);
  forceExit.unref();
  try {
    // A running job is held first; the machine is never left streaming without a server.
    const state = ctx.runtime.controller.getSnapshot().state;
    if (state === 'RUNNING' || state === 'JOGGING') {
      ctx.runtime.controller.feedHold({ actor: { kind: 'system', id: 'shutdown' } });
    }
    await app.close();
    ctx.close();
    process.exit(0);
  } catch (err) {
    app.log.error({ err }, 'error during shutdown');
    process.exit(1);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ host: config.host, port: config.port });
  app.log.info(
    { mode: config.machineMode, agent: config.agentUrl ?? 'not configured' },
    'Envisix CNC server ready',
  );
} catch (err) {
  app.log.error({ err }, 'failed to start');
  process.exit(1);
}
