import { loadConfig } from '../config.js';
import { connectDatabase, disconnectDatabase } from '../database.js';
import { seedDemo } from './demo-data.js';

try {
  await connectDatabase(loadConfig().mongoUri);
  await seedDemo();
  console.log('Seeded PG locations, plants, machines, demo accounts, 12 SAP products and RUN-1042.');
} catch (error) {
  console.error('Demo seed failed:', error.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
