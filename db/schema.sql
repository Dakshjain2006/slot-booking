-- btree_gist lets one constraint combine "=" on a number with "&&" on a range.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS users (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name          text NOT NULL,
  email         text NOT NULL UNIQUE,          -- always stored in lower case
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,                 -- the token itself is never stored
  user_id    integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  id       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name     text NOT NULL UNIQUE,
  capacity integer NOT NULL CHECK (capacity > 0)
);

CREATE TABLE IF NOT EXISTS bookings (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id      integer NOT NULL REFERENCES rooms(id),
  user_id      integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  starts_at    timestamptz NOT NULL,
  ends_at      timestamptz NOT NULL,
  cancelled_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),

  -- Two active bookings for the same room may not overlap in time.
  -- tstzrange includes the start and excludes the end, so 10:00-11:00 and
  -- 11:00-12:00 can both exist.
  CONSTRAINT no_double_booking EXCLUDE USING gist (
    room_id WITH =,
    tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (cancelled_at IS NULL)
);

CREATE INDEX IF NOT EXISTS bookings_by_user ON bookings (user_id, ends_at);
