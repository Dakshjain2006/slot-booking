// These tests run the real app against a real PostgreSQL database.
// WARNING: they empty the tables, so use a separate test database.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import pg from 'pg';
import { createApp } from '../src/app.js';

const connectionString =
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/booking_test';
if (!new URL(connectionString).pathname.endsWith('_test')) {
  throw new Error('The test database name must end in _test');
}

const HOUR = 60 * 60 * 1000;
let pool;
let server;
let base;

before(async () => {
  pool = new pg.Pool({ connectionString, max: 20 });
  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await new Promise((resolve) => {
    server = createApp(pool, { authLimit: 1000 }).listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
  await pool?.end();
});

beforeEach(async () => {
  await pool.query('TRUNCATE users, sessions, rooms, bookings RESTART IDENTITY CASCADE');
  await pool.query("INSERT INTO rooms (name, capacity) VALUES ('A', 4), ('B', 4)");
});

async function call(method, path, { body, cookie } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    data: text ? JSON.parse(text) : null,
    setCookie: response.headers.get('set-cookie'),
  };
}

async function newUser(name) {
  const body = { name, email: `${name}@example.com`, password: 'correct horse' };
  const { status, setCookie } = await call('POST', '/api/signup', { body });
  assert.equal(status, 201);
  return setCookie.split(';')[0];
}

// A slot tomorrow, starting `hour` hours after a fixed point
const dayStart = Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR;
const slot = (hour, hours = 1, roomId = 1) => ({
  roomId,
  startsAt: new Date(dayStart + hour * HOUR).toISOString(),
  endsAt: new Date(dayStart + (hour + hours) * HOUR).toISOString(),
});
const book = (cookie, body) => call('POST', '/api/bookings', { cookie, body });
const countStatus = (results, status) => results.filter((r) => r.status === status).length;

test('50 users book the same slot at once: exactly one succeeds', async () => {
  const cookies = await Promise.all(Array.from({ length: 50 }, (_, i) => newUser(`user${i}`)));
  const results = await Promise.all(cookies.map((cookie) => book(cookie, slot(0))));
  assert.equal(countStatus(results, 201), 1);
  assert.equal(countStatus(results, 409), 49);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM bookings');
  assert.equal(rows[0].n, 1);
});

test('one user sending 10 requests at once cannot pass the limit of 3', async () => {
  const cookie = await newUser('asha');
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => book(cookie, slot(i))));
  assert.equal(countStatus(results, 201), 3);
  assert.equal(countStatus(results, 409), 7);
});

test('overlapping times are refused, but back-to-back times are fine', async () => {
  const [a, b] = [await newUser('a'), await newUser('b')];
  assert.equal((await book(a, slot(2, 2))).status, 201); // 2 to 4
  assert.equal((await book(b, slot(1, 2))).status, 409); // overlaps the start
  assert.equal((await book(b, slot(3, 2))).status, 409); // overlaps the end
  assert.equal((await book(b, slot(1, 4))).status, 409); // covers it all
  assert.equal((await book(b, slot(4))).status, 201); // starts as the other ends
  assert.equal((await book(b, slot(1))).status, 201); // ends as the other starts
  assert.equal((await book(b, slot(2, 2, 2))).status, 201); // same time, other room
});

test('a cancelled slot can be booked again', async () => {
  const [a, b] = [await newUser('a'), await newUser('b')];
  const { data } = await book(a, slot(0));
  assert.equal((await call('DELETE', `/api/bookings/${data.id}`, { cookie: a })).status, 204);
  assert.equal((await book(b, slot(0))).status, 201);
});

test("a user cannot see or cancel another user's booking", async () => {
  const [a, b] = [await newUser('a'), await newUser('b')];
  const { data } = await book(a, slot(0));
  assert.equal((await call('DELETE', `/api/bookings/${data.id}`, { cookie: b })).status, 404);
  assert.deepEqual((await call('GET', '/api/bookings', { cookie: b })).data, []);
  assert.equal((await call('GET', '/api/bookings', { cookie: a })).data.length, 1);

  const query = new URLSearchParams({ from: slot(0).startsAt, to: slot(5).endsAt });
  const busy = await call('GET', `/api/rooms/1/busy?${query}`);
  assert.deepEqual(busy.data, [{ startsAt: slot(0).startsAt, endsAt: slot(0).endsAt }]);
});

test('bookings need a login', async () => {
  assert.equal((await book(undefined, slot(0))).status, 401);
  assert.equal((await book('session=made-up', slot(0))).status, 401);
  assert.equal((await call('GET', '/api/bookings')).status, 401);
});

test('invalid bookings are refused', async () => {
  const cookie = await newUser('asha');
  const past = new Date(Date.now() - HOUR).toISOString();
  const cases = [
    [undefined, 400],
    [{}, 400],
    [{ ...slot(0), roomId: 'x' }, 400],
    [{ ...slot(0), roomId: 999 }, 404],
    [{ ...slot(0), startsAt: past }, 400],
    [{ ...slot(0), startsAt: '2027-01-15T10:00' }, 400], // no time zone
    [slot(0, 5), 400], // too long
    [slot(0, 0.25), 400], // too short
    [slot(2, -1), 400], // ends before it starts
    [slot(24 * 40), 400], // too far ahead
  ];
  for (const [body, expected] of cases) {
    assert.equal((await book(cookie, body)).status, expected, JSON.stringify(body));
  }
});

test('signup, login and logout', async () => {
  const cookie = await newUser('asha');
  assert.equal((await call('GET', '/api/me', { cookie })).data.email, 'asha@example.com');

  const login = (email, password) => call('POST', '/api/login', { body: { email, password } });
  assert.equal((await login('ASHA@example.com', 'correct horse')).status, 200);
  const wrongPassword = await login('asha@example.com', 'wrong');
  const unknownEmail = await login('nobody@example.com', 'wrong');
  assert.equal(wrongPassword.status, 401);
  assert.deepEqual(wrongPassword.data, unknownEmail.data); // does not reveal who has an account

  const again = { name: 'x', email: 'Asha@Example.com', password: 'another one' };
  assert.equal((await call('POST', '/api/signup', { body: again })).status, 409);
  const short = { name: 'x', email: 'x@example.com', password: 'short' };
  assert.equal((await call('POST', '/api/signup', { body: short })).status, 400);

  assert.equal((await call('POST', '/api/logout', { cookie })).status, 204);
  assert.equal((await call('GET', '/api/me', { cookie })).status, 401); // the old cookie is dead
});

test('expired sessions stop working and passwords are not stored', async () => {
  const cookie = await newUser('asha');
  const { rows } = await pool.query('SELECT password_hash FROM users');
  assert.ok(!rows[0].password_hash.includes('correct horse'));
  await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
  assert.equal((await call('GET', '/api/me', { cookie })).status, 401);
});

test('repeated login attempts are limited', async () => {
  const limited = createApp(pool, { authLimit: 2 });
  const other = await new Promise((resolve) => {
    const s = limited.listen(0, '127.0.0.1', () => resolve(s));
  });
  const attempt = () => fetch(`http://127.0.0.1:${other.address().port}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'a@example.com', password: 'guess' }),
  }).then((r) => r.status);
  assert.deepEqual([await attempt(), await attempt(), await attempt()], [401, 401, 429]);
  other.closeAllConnections();
  await new Promise((resolve) => other.close(resolve));
});
