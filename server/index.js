import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

dotenv.config({ path: fileURLToPath(new URL('./.env', import.meta.url)) });

let config;
try {
  config = loadConfig();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

if (config) {
  const app = createApp({ config });
  const server = app.listen(config.port, () => {
    console.log(`Server running on port ${config.port}`);
  });

  server.on('error', (error) => {
    console.error('Server failed to start.', { code: error.code });
    process.exitCode = 1;
  });
}
