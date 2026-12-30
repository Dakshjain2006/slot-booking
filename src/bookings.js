import { HttpError } from './errors.js';

export const MAX_UPCOMING = 3;
const EXCLUSION_VIOLATION = '23P01'; // PostgreSQL error codes
const FOREIGN_KEY_VIOLATION = '23503';

const COLUMNS = `id, room_id AS "roomId", starts_at AS "startsAt", ends_at AS "endsAt"`;

export async function createBooking(pool, userId, { roomId, startsAt, endsAt }) {
  const client = await pool.connect(); // a transaction must stay on one connection
  try {
    await client.query('BEGIN');

    // Lock this user's row. Without it, two requests sent together could both
    // count 2 bookings, both pass the check, and leave the user with 4.
    await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const { rows: [{ count }] } = await client.query(
      `SELECT count(*)::int AS count FROM bookings
       WHERE user_id = $1 AND cancelled_at IS NULL AND ends_at > now()`,
      [userId],
    );
    if (count >= MAX_UPCOMING) {
      throw new HttpError(409, `You can have at most ${MAX_UPCOMING} upcoming bookings`);
    }

    // There is no "is the slot free?" query first. Someone else could take the
    // slot between that query and the insert. The database constraint decides.
    const { rows } = await client.query(
      `INSERT INTO bookings (room_id, user_id, starts_at, ends_at)
       VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
      [roomId, userId, startsAt, endsAt],
    );
    await client.query('COMMIT');
    return rows[0];
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.code === EXCLUSION_VIOLATION) {
      throw new HttpError(409, 'This room is already booked for that time');
    }
    if (error.code === FOREIGN_KEY_VIOLATION) throw new HttpError(404, 'Room not found');
    throw error;
  } finally {
    client.release();
  }
}

export async function listRooms(pool) {
  const { rows } = await pool.query('SELECT id, name, capacity FROM rooms ORDER BY id');
  return rows;
}

// Shows only the times. Who booked the room stays private.
export async function listBusyTimes(pool, roomId, { from, to }) {
  const { rows } = await pool.query(
    `SELECT starts_at AS "startsAt", ends_at AS "endsAt" FROM bookings
     WHERE room_id = $1 AND cancelled_at IS NULL
       AND tstzrange(starts_at, ends_at) && tstzrange($2::timestamptz, $3::timestamptz)
     ORDER BY starts_at`,
    [roomId, from, to],
  );
  return rows;
}

export async function listMyBookings(pool, userId) {
  const { rows } = await pool.query(
    `SELECT bookings.id, rooms.name AS "roomName",
            starts_at AS "startsAt", ends_at AS "endsAt"
     FROM bookings JOIN rooms ON rooms.id = bookings.room_id
     WHERE user_id = $1 AND cancelled_at IS NULL AND ends_at > now()
     ORDER BY starts_at`,
    [userId],
  );
  return rows;
}

export async function cancelBooking(pool, userId, bookingId) {
  // The user_id condition stops people cancelling each other's bookings.
  const { rowCount } = await pool.query(
    `UPDATE bookings SET cancelled_at = now()
     WHERE id = $1 AND user_id = $2 AND cancelled_at IS NULL AND starts_at > now()`,
    [bookingId, userId],
  );
  if (rowCount === 0) throw new HttpError(404, 'No upcoming booking with this id');
}
