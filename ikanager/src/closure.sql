-- Controles del ensayo. Los diarios anteriores conservan sus esquemas y datos.
CREATE TABLE h46_log (
  seq INTEGER PRIMARY KEY CHECK(seq>0),
  mode TEXT NOT NULL CHECK(mode IN ('active','paused','restored','verified')),
  cycle INTEGER NOT NULL,
  release TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  check_code TEXT NOT NULL,
  assessment TEXT NOT NULL,
  saved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
--> statement-breakpoint
CREATE TABLE h46_guard (ok INTEGER NOT NULL CHECK(ok=1));
--> statement-breakpoint
CREATE TABLE h46_recovery (
  cycle INTEGER NOT NULL, bucket TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(cycle,bucket)
);
--> statement-breakpoint
CREATE TABLE h46_benchmark (
  name TEXT NOT NULL, replica INTEGER NOT NULL, digest TEXT NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY(name,replica)
);
