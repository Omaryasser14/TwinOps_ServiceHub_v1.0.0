-- TwinOps ServiceHub database schema (SQLite)
-- Applied automatically on server start (idempotent) and by scripts/seed.js.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT    NOT NULL UNIQUE,
  display_name  TEXT    NOT NULL,
  role          TEXT    NOT NULL CHECK (role IN ('operator', 'engineer')),
  password_hash TEXT    NOT NULL,
  created_at    TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS machines (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL UNIQUE,
  type        TEXT    NOT NULL CHECK (type IN ('heating', 'forming', 'cooling', 'other')),
  min_temp_c  REAL    NOT NULL,
  max_temp_c  REAL    NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL,
  CHECK (min_temp_c < max_temp_c)
);

-- Temperature readings from the digital twin (seed data + simulator stand in for the live feed)
CREATE TABLE IF NOT EXISTS readings (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  machine_id    INTEGER NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
  temperature_c REAL    NOT NULL,
  recorded_at   TEXT    NOT NULL,
  source        TEXT    NOT NULL DEFAULT 'seed'
);
CREATE INDEX IF NOT EXISTS ix_readings_machine_time ON readings (machine_id, recorded_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS tickets (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  machine_id       INTEGER NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
  fault_type       TEXT    NOT NULL CHECK (fault_type IN ('overheating', 'under_temperature', 'slow_warmup', 'mechanical', 'other')),
  priority         TEXT    NOT NULL CHECK (priority IN ('low', 'medium', 'high')),
  description      TEXT    NOT NULL,
  observed_temp_c  REAL,
  status           TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
  created_by       INTEGER NOT NULL REFERENCES users(id),
  assigned_to      INTEGER REFERENCES users(id),
  resolution_notes TEXT,
  created_at       TEXT    NOT NULL,
  updated_at       TEXT    NOT NULL,
  started_at       TEXT,
  resolved_at      TEXT
);
CREATE INDEX IF NOT EXISTS ix_tickets_machine ON tickets (machine_id);
CREATE INDEX IF NOT EXISTS ix_tickets_status ON tickets (status);
-- Business rule backstop: at most one non-resolved ticket per (machine, fault type).
-- The POST handler checks this first and returns 409; the index guarantees it even under races.
CREATE UNIQUE INDEX IF NOT EXISTS ux_tickets_one_open_per_fault
  ON tickets (machine_id, fault_type) WHERE status <> 'resolved';

-- Server-side session store (sessions survive a server restart)
CREATE TABLE IF NOT EXISTS sessions (
  sid     TEXT    PRIMARY KEY,
  sess    TEXT    NOT NULL,
  expires INTEGER NOT NULL
);
