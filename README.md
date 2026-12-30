# Slot booking

A web app for booking shared rooms. The database itself guarantees that a room can never be booked twice for the same time, even when many people press "Book" at the same moment.

![The booking page](docs/screenshot.png)

**Built with:** Node.js, Express, PostgreSQL, and plain HTML, CSS and JavaScript

## Run it

You need Node.js 20.12+ and Docker, or your own PostgreSQL 14+.

```bash
docker compose up -d        # starts PostgreSQL
cp .env.example .env        # Windows Command Prompt: copy .env.example .env
npm install
npm run setup               # creates the tables and sample rooms
npm start                   # http://localhost:3000
```

## Preventing double bookings

The obvious approach is to check that the slot is free, then insert the booking. It fails when two requests run together: both check, both see a free slot, and both insert.

Here the database decides, through an exclusion constraint:

```sql
EXCLUDE USING gist (
  room_id WITH =,
  tstzrange(starts_at, ends_at) WITH &&
) WHERE (cancelled_at IS NULL)
```

It means that no two active bookings may have the same room and overlapping times. The second insert fails, and the API replies with `409 Conflict`. A `UNIQUE` constraint would not be enough, because 10:00–12:00 and 11:00–13:00 overlap without having the same start.

Each user can also hold at most three upcoming bookings. That rule needs a count before the insert, so the transaction first locks the user's row with `SELECT ... FOR UPDATE`.

## Tests

The tests use a real database and empty its tables, so they need their own:

```bash
docker compose exec db createdb -U postgres booking_test
npm test
```

They cover, among others:

- 50 users booking the same slot at once: exactly one succeeds
- one user sending 10 requests at once: exactly three succeed
- every kind of overlap, and back-to-back bookings
- users trying to read or cancel each other's bookings

## API

| Method and path | What it does | Login |
| --- | --- | --- |
| `POST /api/signup`, `/api/login`, `/api/logout` | Account and session | No |
| `GET /api/me` | Current user | Yes |
| `GET /api/rooms` | All rooms | No |
| `GET /api/rooms/:id/busy?from=&to=` | Taken times, without names | No |
| `GET /api/bookings` | My upcoming bookings | Yes |
| `POST /api/bookings` | Book a room | Yes |
| `DELETE /api/bookings/:id` | Cancel my booking | Yes |

## Security

- Passwords are hashed with scrypt and a random salt.
- The session cookie is `HttpOnly` and `SameSite=Strict`. The database stores only a hash of the session token.
- All SQL uses parameters, and the page never inserts user text as HTML.
- Signup and login attempts are limited per address.

## Limits

- There is no email verification or password reset.
- Rooms are added in the database, as there is no admin page.
- The rate limiter keeps its counts in memory, so running several servers would need a shared store.
