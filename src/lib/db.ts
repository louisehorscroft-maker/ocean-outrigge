import { env } from 'cloudflare:workers';

/** The D1 database binding. All queries use prepare/bind with bound parameters. */
export function db(): D1Database {
  return env.DB;
}

/** Current time as Unix epoch seconds, matching the database timestamps. */
export function now(): number {
  return Math.floor(Date.now() / 1000);
}
