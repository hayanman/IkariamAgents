CREATE TABLE ik_gate (
  id INTEGER PRIMARY KEY CHECK(id=1),
  sealed INTEGER NOT NULL CHECK(sealed IN (0,1))
);
--> statement-breakpoint
CREATE TABLE ik_heads (
  slot TEXT PRIMARY KEY NOT NULL,
  seed TEXT NOT NULL, seq INTEGER NOT NULL, version INTEGER NOT NULL,
  checksum TEXT NOT NULL, archive INTEGER NOT NULL CHECK(archive IN (0,1))
);
--> statement-breakpoint
CREATE TABLE ik_controls (
  slot TEXT PRIMARY KEY NOT NULL REFERENCES ik_heads(slot),
  journal TEXT NOT NULL, seq INTEGER NOT NULL, version INTEGER NOT NULL,
  checksum TEXT NOT NULL, projection TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE ik_events (
  slot TEXT NOT NULL REFERENCES ik_heads(slot), seq INTEGER NOT NULL,
  request_id TEXT NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(slot,seq), UNIQUE(slot,request_id)
);
--> statement-breakpoint
CREATE TABLE ik_receipts (
  slot TEXT NOT NULL, request_id TEXT NOT NULL, seq INTEGER NOT NULL,
  receipt TEXT NOT NULL, PRIMARY KEY(slot,request_id),
  FOREIGN KEY(slot,seq) REFERENCES ik_events(slot,seq)
);
--> statement-breakpoint
CREATE TABLE ik_holds (
  slot TEXT PRIMARY KEY NOT NULL REFERENCES ik_heads(slot),
  seq INTEGER NOT NULL, payload TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE ik_guard (
  ok INTEGER NOT NULL CHECK(ok=1)
);
