CREATE TABLE h44_captures (
  position INTEGER PRIMARY KEY,
  capture TEXT NOT NULL UNIQUE,
  payload TEXT NOT NULL,
  digest TEXT NOT NULL,
  stored_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
--> statement-breakpoint
CREATE TABLE h44_checks (
  consistent INTEGER NOT NULL CHECK(consistent=1)
);
