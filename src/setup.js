// Creates the tables and adds sample rooms. Safe to run more than once.
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { config } from './config.js';

const client = new pg.Client({ connectionString: config.databaseUrl });
await client.connect();
try {
  for (const file of ['schema.sql', 'seed.sql']) {
    await client.query(await readFile(new URL(`../db/${file}`, import.meta.url), 'utf8'));
  }
  console.log('Database is ready.');
} finally {
  await client.end();
}
