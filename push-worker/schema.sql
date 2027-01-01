-- Dedicated private D1 database. Never share with unrelated applications.
CREATE TABLE IF NOT EXISTS devices (
 device_hash TEXT PRIMARY KEY,
 endpoint TEXT NOT NULL UNIQUE,
 p256dh TEXT NOT NULL,
 auth TEXT NOT NULL,
 timezone TEXT NOT NULL,
 schedules TEXT NOT NULL,
 last_slot TEXT,
 test_due_at INTEGER NOT NULL DEFAULT 0,
 last_attempt INTEGER NOT NULL DEFAULT 0,
 last_test INTEGER NOT NULL DEFAULT 0,
 updated_at INTEGER NOT NULL
);
