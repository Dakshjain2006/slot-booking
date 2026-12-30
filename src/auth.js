import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError } from './errors.js';

const scryptAsync = promisify(scrypt);
const SESSION_DAYS = 7;
const COOKIE = 'session';

// scrypt is slow on purpose, which makes guessing stolen hashes expensive.
// The random salt gives two users with the same password different hashes.
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export async function checkPassword(password, stored) {
  const [salt, expected] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  return timingSafeEqual(await scryptAsync(password, salt, 64), expected);
}

// Used when the email is unknown, so that login takes the same time either way
// and does not reveal which emails have accounts.
const dummyHash = await hashPassword('no such user');

const hashToken = (token) => createHash('sha256').update(token).digest('hex');

function readToken(req) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === COOKIE) return value;
  }
  return null;
}

export function createAuth(pool, { secureCookie }) {
  const cookieOptions = {
    httpOnly: true, // page scripts cannot read it
    sameSite: 'strict', // other sites cannot make requests with it
    secure: secureCookie, // HTTPS only in production
    path: '/',
  };

  async function startSession(res, userId) {
    const token = randomBytes(32).toString('hex');
    await pool.query('DELETE FROM sessions WHERE user_id = $1 AND expires_at <= now()', [userId]);
    await pool.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, now() + make_interval(days => $3))`,
      [hashToken(token), userId, SESSION_DAYS],
    );
    res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000 });
  }

  async function signUp(res, { name, email, password }) {
    const { rows } = await pool.query(
      `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, name, email`,
      [name, email, await hashPassword(password)],
    );
    if (rows.length === 0) throw new HttpError(409, 'An account with this email already exists');
    await startSession(res, rows[0].id);
    return rows[0];
  }

  async function logIn(res, { email, password }) {
    const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    const user = rows[0];
    const matches = await checkPassword(password, user?.password_hash ?? dummyHash);
    if (!user || !matches) throw new HttpError(401, 'Wrong email or password');
    await startSession(res, user.id);
    return { id: user.id, name: user.name, email: user.email };
  }

  async function logOut(req, res) {
    const token = readToken(req);
    if (token) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
    res.clearCookie(COOKIE, cookieOptions);
  }

  // Middleware: stops the request unless the user is logged in.
  async function requireUser(req, res, next) {
    const token = readToken(req);
    if (!token) throw new HttpError(401, 'Please log in first');
    const { rows } = await pool.query(
      `SELECT users.id, users.name, users.email
       FROM sessions JOIN users ON users.id = sessions.user_id
       WHERE token_hash = $1 AND expires_at > now()`,
      [hashToken(token)],
    );
    if (rows.length === 0) throw new HttpError(401, 'Please log in first');
    req.user = rows[0];
    next();
  }

  return { signUp, logIn, logOut, requireUser };
}
