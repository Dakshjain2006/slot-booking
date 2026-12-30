import { HttpError } from './errors.js';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
// Requires a time zone, for example 2027-01-15T10:00:00+05:30 or ...Z
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

function text(value, label, min, max) {
  if (typeof value !== 'string') throw new HttpError(400, `${label} is required`);
  if (value.length < min || value.length > max) {
    throw new HttpError(400, `${label} must be ${min} to ${max} characters`);
  }
  return value;
}

export function parseId(value, label) {
  const id = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(id) || id < 1 || id > 2147483647) {
    throw new HttpError(400, `${label} is not valid`);
  }
  return id;
}

export function parseTime(value, label) {
  const time = typeof value === 'string' && ISO_TIME.test(value) ? new Date(value) : null;
  if (!time || Number.isNaN(time.getTime())) {
    throw new HttpError(400, `${label} must be a date and time with a time zone`);
  }
  return time;
}

function parseEmail(value) {
  const email = text(value, 'Email', 3, 254).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Email is not valid');
  return email;
}

export function parseSignUp(body) {
  return {
    name: text(typeof body?.name === 'string' ? body.name.trim() : body?.name, 'Name', 1, 80),
    email: parseEmail(body?.email),
    password: text(body?.password, 'Password', 8, 128),
  };
}

export function parseLogIn(body) {
  return { email: parseEmail(body?.email), password: text(body?.password, 'Password', 1, 128) };
}

export function parseBooking(body, now = new Date()) {
  const roomId = parseId(body?.roomId, 'Room');
  const startsAt = parseTime(body?.startsAt, 'Start time');
  const endsAt = parseTime(body?.endsAt, 'End time');
  const minutes = (endsAt - startsAt) / MINUTE;

  if (startsAt <= now) throw new HttpError(400, 'Start time must be in the future');
  if (startsAt - now > 30 * DAY) throw new HttpError(400, 'You can book up to 30 days ahead');
  if (minutes < 30 || minutes > 240) {
    throw new HttpError(400, 'A booking must be between 30 minutes and 4 hours');
  }
  return { roomId, startsAt, endsAt };
}

export function parseRange(query) {
  const from = parseTime(query.from, 'from');
  const to = parseTime(query.to, 'to');
  if (to <= from || to - from > 31 * DAY) throw new HttpError(400, '"to" must be after "from", by at most 31 days');
  return { from, to };
}
