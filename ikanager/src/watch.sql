-- Ampliación optativa de H1.5.7. Nunca se reescribe la copia de partida.
CREATE TABLE IF NOT EXISTS silent_scans (
    world_id TEXT NOT NULL, account_id TEXT NOT NULL, observed_at TEXT NOT NULL,
    known_at TEXT NOT NULL, recorded_at TEXT NOT NULL,
    payload TEXT NOT NULL CHECK(json_valid(payload)),
    PRIMARY KEY (world_id,account_id,observed_at),
    CHECK (known_at < observed_at AND observed_at <= recorded_at)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS silent_reviews (
    world_id TEXT NOT NULL, account_id TEXT NOT NULL, observed_at TEXT NOT NULL,
    recorded_at TEXT NOT NULL CHECK(recorded_at >= observed_at), basis TEXT NOT NULL,
    PRIMARY KEY (world_id,account_id,observed_at),
    FOREIGN KEY (world_id,account_id,observed_at) REFERENCES silent_scans
) STRICT, WITHOUT ROWID;
