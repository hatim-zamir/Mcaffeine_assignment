const { loadConfig } = require('./config/env');
const { createApp } = require('./app');

async function main() {
  const config = loadConfig();
  const { app } = await createApp({ config });
  app.listen(config.port, () => {
    console.log(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'INFO',
        message: 'Centralized Master Logs server listening',
        url: `http://localhost:${config.port}`,
      })
    );
  });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
