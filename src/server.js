import pg from 'pg';
import { createApp } from './app.js';
import { config } from './config.js';

const pool = new pg.Pool({ connectionString: config.databaseUrl });
pool.on('error', (error) => console.error('Database connection lost:', error.message));

const app = createApp(pool, { isProduction: config.isProduction });
app.listen(config.port, (error) => {
  if (error) throw error;
  console.log(`Listening on http://localhost:${config.port}`);
});
