-- Historial opcional. Se añade solo al recibir un panel verificado.
CREATE TABLE IF NOT EXISTS shrine_readings (
    world_id TEXT NOT NULL, account_id TEXT NOT NULL,
    observed_at TEXT NOT NULL, recorded_at TEXT NOT NULL,
    payload TEXT NOT NULL CHECK(json_valid(payload)),
    CHECK(recorded_at >= observed_at),
    PRIMARY KEY (world_id, account_id, observed_at)
) STRICT, WITHOUT ROWID;
