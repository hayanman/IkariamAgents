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

-- H1.5.4. El vino sigue usando wine_readings. Cada campo extra conserva su reloj.
CREATE TABLE IF NOT EXISTS resource_fields (
    field_id INTEGER PRIMARY KEY,
    world_id TEXT NOT NULL, account_id TEXT NOT NULL, city_id TEXT NOT NULL,
    path TEXT NOT NULL, source TEXT NOT NULL, capture_id TEXT NOT NULL,
    observed_at TEXT NOT NULL, recorded_at TEXT NOT NULL CHECK(recorded_at >= observed_at),
    value REAL NOT NULL CHECK(value >= 0),
    FOREIGN KEY (world_id, account_id, city_id) REFERENCES cities,
    UNIQUE (world_id, account_id, city_id, path, source, capture_id)
) STRICT;

CREATE INDEX IF NOT EXISTS by_resource_field
    ON resource_fields (world_id, account_id, city_id, path, observed_at DESC, recorded_at);

-- H1.5.5.2. Una revisión de una vista tiene un único conjunto de campos.
-- Los controles de la tabla nunca son saldos de ciudad ni pruebas de entrega.
CREATE TABLE IF NOT EXISTS collection_receipts (
    world_id TEXT NOT NULL, account_id TEXT NOT NULL, source TEXT NOT NULL,
    capture_id TEXT NOT NULL, recorded_at TEXT NOT NULL, fingerprint TEXT NOT NULL,
    transit INTEGER CHECK(transit >= 0), total INTEGER CHECK(total >= transit),
    CHECK((transit IS NULL) = (total IS NULL)),
    PRIMARY KEY (world_id, account_id, source, capture_id)
) STRICT, WITHOUT ROWID;

-- La curva se guarda antes de conocer la hora de la siguiente visita.
-- Se puede contrastar con una lectura inesperada sin interpolar el dato real.
CREATE TABLE IF NOT EXISTS forecast_origins (
    world_id TEXT NOT NULL, account_id TEXT NOT NULL, city_id TEXT NOT NULL,
    resource TEXT NOT NULL, known_at TEXT NOT NULL, model TEXT NOT NULL,
    curve TEXT NOT NULL CHECK(json_valid(curve)),
    PRIMARY KEY (world_id, account_id, city_id, resource, model, known_at),
    FOREIGN KEY (world_id, account_id, city_id) REFERENCES cities
) STRICT, WITHOUT ROWID;

-- El dictamen se registra aparte: por defecto ninguna comparación es limpia.
CREATE TABLE IF NOT EXISTS forecast_reviews (
    world_id TEXT NOT NULL, account_id TEXT NOT NULL, city_id TEXT NOT NULL,
    resource TEXT NOT NULL, observed_at TEXT NOT NULL, recorded_at TEXT NOT NULL,
    classification TEXT NOT NULL CHECK(classification IN ('clean','manual','unexplained')),
    basis TEXT NOT NULL, CHECK(recorded_at >= observed_at),
    PRIMARY KEY (world_id, account_id, city_id, resource, observed_at, recorded_at),
    FOREIGN KEY (world_id, account_id, city_id) REFERENCES cities
) STRICT, WITHOUT ROWID;
