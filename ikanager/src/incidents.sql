-- Extensión opcional. Se añade al guardar la primera evidencia de H1.5.9.
CREATE TABLE IF NOT EXISTS incident_frames (
    world_id TEXT NOT NULL, account_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('routes','tavern','production','failure','benchmark','prediction')),
    subject TEXT NOT NULL, observed_at TEXT NOT NULL, recorded_at TEXT NOT NULL,
    payload TEXT NOT NULL CHECK(json_valid(payload)),
    CHECK(recorded_at >= observed_at),
    PRIMARY KEY (world_id,account_id,kind,subject,observed_at)
) STRICT, WITHOUT ROWID;
