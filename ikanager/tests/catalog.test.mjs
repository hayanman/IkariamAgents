import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { catalog, regimes, resources } from '../src/catalog.mjs';
import {
  affectedTypes, classifyCityField, classifyDiscrepancy, describe, validateCatalog
} from '../src/classification.mjs';

const cli = fileURLToPath(new URL('../examples/catalog.mjs', import.meta.url));
const run = arg => execFileSync(process.execPath, [cli, arg], {encoding: 'utf8'});
const sample = describe('resource.stock');

test('el catálogo cubre las áreas y comportamientos declarados', () => {
  assert.equal(validateCatalog(catalog), 184);
  assert.equal(new Set(catalog.map(x => x.domain)).size, 14);
  assert.deepEqual(new Set(catalog.map(x => x.regime)), new Set(Object.keys(regimes)));
  for (const row of catalog) {
    assert.deepEqual(row.keys.slice(0, 2), ['world', 'account']);
    assert.equal(describe(row.id), row);
  }
  assert.equal(describe('toString'), null);
  assert.throws(() => { sample.keys.push('other'); }, TypeError);
});

test('la validación rechaza catálogos vacíos, fichas incompletas y claves duplicadas', () => {
  assert.throws(() => validateCatalog([]), /vacío/);
  assert.throws(() => validateCatalog([sample, sample]), /repetido/);
  for (const field of ['review', 'source', 'label', 'unit', 'domain']) {
    assert.throws(() => validateCatalog([{...sample, [field]: ' '}]), /incompleta/);
  }
  assert.throws(() => validateCatalog([{...sample, regime: 'toString'}]), /desconocido/);
  for (const keys of [['account'], ['world', 'account', 'account']]) {
    assert.throws(() => validateCatalog([{...sample, keys}]), /Clave/);
  }
});

test('las dependencias deben existir y no pueden formar ciclos', () => {
  const x = describe('wine.coverage');
  assert.throws(() => validateCatalog([x]), /ausente/);
  assert.throws(() => validateCatalog([{...x, inputs: []}]), /Entradas/);
  assert.throws(() => validateCatalog([{...sample, inputs: [x.id]}]), /Entradas/);
  const a = {...x, inputs: ['wine.net']};
  const b = {...describe('wine.net'), inputs: [x.id]};
  assert.throws(() => validateCatalog([a, b]), /circular/);
});

test('la cobertura depende indirectamente del consumo y de los compromisos de recursos', () => {
  assert.deepEqual(affectedTypes('wine.consumption'), ['wine.net', 'wine.coverage']);
  assert.deepEqual(affectedTypes('plan.reserved'), ['resource.available', 'wine.coverage']);
  assert.deepEqual(affectedTypes('plan.ships'), ['fleet.available']);
  assert.deepEqual(affectedTypes('movement.receipt'), ['wine.coverage']);
  assert.deepEqual(affectedTypes('city.name'), []);
  assert.throws(() => affectedTypes('unknown.field'), /desconocida/);
});

test('los cinco materiales comparten una definición y conservan la dimensión de recurso', () => {
  assert.deepEqual(resources, ['wood', 'wine', 'marble', 'crystal', 'sulfur']);
  assert.deepEqual(sample.keys, ['world', 'account', 'city', 'resource']);
  for (const resource of resources) {
    assert.deepEqual(classifyCityField('stocks.' + resource),
      {status: 'field', id: 'resource.stock', resource});
    assert.deepEqual(classifyCityField('production_per_hour.' + resource),
      {status: 'field', id: 'resource.production', resource});
  }
  assert.equal(sample.regime, 'balance');
  assert.equal(describe('resource.production').regime, 'rate');
});

test('un campo desconocido o una tasa ausente jamás introduce un valor', () => {
  for (const input of ['stocks.glass', 'stocks.gold', 'production_per_hour', 'stocks.wine.other',
                      'stocks.', 'foo.wine', 'constructor', null, undefined]) {
    assert.deepEqual(classifyCityField(input), {status: 'unclassified'});
  }
  const supplied = ['stocks.wine', 'production_per_hour.wood', 'production_per_hour.sulfur'];
  const mapped = supplied.map(classifyCityField);
  assert.equal(mapped.some(x => x.id === 'resource.production' && x.resource === 'wine'), false);
});

test('campos urbanos simples y colecciones se distinguen antes de importar', () => {
  const simple = ['name', 'coordinates', 'capital', 'island_resource', 'population',
    'satisfaction', 'corruption_pct', 'wine_consumption_per_hour'];
  const collections = ['buildings', 'capacity', 'protected'];
  for (const field of [...simple, ...collections]) {
    const {status, id} = classifyCityField(field);
    assert.ok(describe(id));
    assert.equal(status, collections.includes(field) ? 'collection' : 'field');
  }
  assert.equal(classifyCityField('wine_consumption_per_hour').id, 'wine.consumption');
});

test('la parcela identifica puertos distintos y los cuatro estados de nivel se mantienen separados', () => {
  for (const suffix of ['level', 'active', 'queued', 'offer']) {
    assert.ok(describe('building.' + suffix).keys.includes('plot'));
  }
  assert.ok(describe('building.queued').keys.includes('order'));
  assert.equal(describe('building.finish').regime, 'deadline');
  assert.equal(describe('building.level').regime, 'event');
});

test('una hora anunciada jamás sirve como prueba de recepción o de regreso', () => {
  for (const [when, fact] of [['movement.eta', 'movement.receipt'],
                             ['movement.returnDue', 'movement.returned'],
                             ['movement.loadingDue', 'movement.departure']]) {
    assert.equal(describe(when).regime, 'deadline');
    assert.equal(describe(fact).regime, 'event');
    assert.ok(!affectedTypes(when).includes(fact));
  }
  assert.ok(describe('fleet.free').keys.includes('shipClass'));
  assert.equal(describe('fleet.available').regime, 'derived');
  assert.equal(describe('fleet.purchased').regime,'event');
  assert.equal(describe('fleet.loginBonus').regime,'event');
  assert.equal(describe('fleet.bonusUntil').regime,'deadline');
  assert.equal(describe('fleet.upgradeLevel').regime,'setting');
});

test('una desviación puede tener un aviso, respaldo manual, un intento pendiente o causa desconocida', () => {
  for (const [signals, status] of [[[], 'unexplained'], [['player_notice'], 'manual_reported'],
    [['manual_record'], 'manual_supported'], [['open_attempt'], 'attempt_unresolved']]) {
    assert.deepEqual(classifyDiscrepancy(signals), {status, useForRateCalibration: false});
  }
  assert.throws(() => classifyDiscrepancy(['large_error']), /desconocida/);
});

test('las causas en competencia se conservan aunque se repita o reordene la evidencia', () => {
  for (const facts of [['player_notice', 'open_attempt'], ['manual_record', 'open_attempt'],
    ['open_attempt', 'manual_record', 'manual_record'], ['conflicting_evidence']]) {
    assert.deepEqual(classifyDiscrepancy(facts), {status: 'ambiguous', useForRateCalibration: false});
  }
});

test('la ficha breve, la exportación y el diccionario publicado reflejan la misma fuente', () => {
  assert.equal(JSON.parse(run('movement.eta')).regime, 'deadline');
  assert.deepEqual(JSON.parse(run('--json')), {version: 1, regimes, catalog});
  assert.equal(run('--markdown'), readFileSync(new URL('../docs/variables.md', import.meta.url), 'utf8'));
  const r = spawnSync(process.execPath, [cli, 'unknown.field'], {encoding: 'utf8'});
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
});
