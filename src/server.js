import { once } from 'node:events';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { connectDatabase, disconnectDatabase } from './database.js';
import { processNextBatch } from './services/batches.js';

async function main() {
  const config = loadConfig();
  await connectDatabase(config.mongoUri);
  const server = createApp({ auth: config.auth }).listen(config.port, '127.0.0.1');
  await once(server, 'listening');
  console.log(`PG QC API listening on http://127.0.0.1:${server.address().port}/api/v1`);

  let work = null;
  function poll() {
    work ??= processNextBatch().catch(error => console.error('Batch processing failed:', error.name)).finally(() => { work = null; });
  }
  const timer = setInterval(poll, 2000);
  poll();
  const stop = async () => {
    clearInterval(timer);
    server.close();
    await work;
    await disconnectDatabase();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

main().catch(async error => {
  console.error('Startup failed:', error.name === 'MongooseServerSelectionError' ? 'Local MongoDB is unavailable.' : error.message);
  await disconnectDatabase();
  process.exitCode = 1;
});
