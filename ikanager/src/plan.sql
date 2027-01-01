-- H4.5. Los planes se aíslan por propietario y escenario de ensayo.
CREATE TABLE h45_steps (
  owner TEXT NOT NULL, plan TEXT NOT NULL,
  seq INTEGER NOT NULL CHECK(seq>0), request_id TEXT NOT NULL,
  body TEXT NOT NULL, previous TEXT NOT NULL, digest TEXT NOT NULL,
  verified INTEGER NOT NULL CHECK(verified=1),
  saved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(owner,plan,seq), UNIQUE(owner,plan,request_id)
);
--> statement-breakpoint
CREATE TABLE h45_heads (
  owner TEXT NOT NULL, plan TEXT NOT NULL,
  seq INTEGER NOT NULL, digest TEXT NOT NULL,
  PRIMARY KEY(owner,plan),
  FOREIGN KEY(owner,plan,seq) REFERENCES h45_steps(owner,plan,seq)
);
