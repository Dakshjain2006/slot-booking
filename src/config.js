import { existsSync } from 'node:fs';

// Node can read .env files itself, so no extra package is needed.
if (existsSync('.env')) process.loadEnvFile('.env');

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/booking',
  isProduction: process.env.NODE_ENV === 'production',
};
