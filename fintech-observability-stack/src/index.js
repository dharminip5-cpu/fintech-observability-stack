import { loadConfig, loadDotEnv, safeConfigSummary } from './config.js';
import { createApp } from './server.js';

loadDotEnv();
const config = loadConfig();
const { server, logger, close } = createApp(config);

server.listen(config.port, config.host, () => {
  logger.info('ShopLend API server started', {
    url: `http://${config.host}:${config.port}`,
    dashboardUrl: `http://${config.host}:${config.port}/dashboard`,
    metricsUrl: `http://${config.host}:${config.port}/metrics`,
    config: safeConfigSummary(config),
  });
});

async function shutdown(signal) {
  logger.info('Graceful shutdown initiated', { signal });
  try {
    await close();
    logger.info('Server closed cleanly', { signal });
    process.exit(0);
  } catch (err) {
    logger.error('Error during shutdown', { signal, error: err.message });
    process.exit(1);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
