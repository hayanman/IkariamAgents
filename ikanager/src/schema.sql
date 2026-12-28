-- H1. Una ciudad puede cambiar de nombre sin cambiar su clave.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS cities (
    world_id   TEXT NOT NULL,
    account_id TEXT NOT NULL,
    city_id    TEXT NOT NULL,
    name       TEXT NOT NULL,
    PRIMARY KEY (world_id, account_id, city_id)
) STRICT;

-- Una fila por lectura de vino. Los instantes usan UTC con precisión de segundo.
CREATE TABLE IF NOT EXISTS wine_readings (
    reading_id  INTEGER PRIMARY KEY,
    world_id    TEXT NOT NULL,
    account_id  TEXT NOT NULL,
    city_id     TEXT NOT NULL,
    source      TEXT NOT NULL,
    event_id    TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    recorded_at TEXT NOT NULL CHECK (recorded_at >= observed_at),
    units       INTEGER NOT NULL CHECK (units >= 0),
    FOREIGN KEY (world_id, account_id, city_id)
        REFERENCES cities (world_id, account_id, city_id),
    UNIQUE (world_id, account_id, city_id, source, event_id)
) STRICT;

CREATE INDEX IF NOT EXISTS by_observation
    ON wine_readings (world_id, account_id, city_id, observed_at DESC, recorded_at);

-- La tasa es una hipótesis del escenario. Las previsiones nunca alimentan las lecturas.
CREATE TABLE IF NOT EXISTS wine_forecasts (
    forecast_id INTEGER PRIMARY KEY,
    reading_id  INTEGER NOT NULL REFERENCES wine_readings (reading_id),
    model       TEXT NOT NULL,
    known_at    TEXT NOT NULL,
    target_at   TEXT NOT NULL CHECK (target_at >= known_at),
    net_use_per_hour REAL NOT NULL CHECK (net_use_per_hour >= 0),
    max_age_minutes  INTEGER NOT NULL CHECK (max_age_minutes >= 0),
    estimated_units  REAL NOT NULL CHECK (estimated_units >= 0),
    UNIQUE (reading_id, model, known_at, target_at, net_use_per_hour, max_age_minutes)
) STRICT;

-- H1.5.3. La identidad de la prueba es independiente de la del movimiento.
-- Se conservan las pruebas. Los efectos se reconstruyen sin mutar los saldos.
CREATE TABLE IF NOT EXISTS shipment_evidence (
    world_id    TEXT NOT NULL,
    account_id  TEXT NOT NULL,
    source      TEXT NOT NULL,
    evidence_id TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    payload     TEXT NOT NULL CHECK (json_valid(payload)),
    PRIMARY KEY (world_id, account_id, source, evidence_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS shipment_at_cut
    ON shipment_evidence (world_id, account_id, recorded_at, source, evidence_id);
