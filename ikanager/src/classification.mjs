import { catalog, regimes, resources } from './catalog.mjs';

// Verifica la estructura del inventario. Que exista una definición no acredita
// la lectura de la interfaz, su vigencia, una fórmula ni la ejecución de una orden.
export function validateCatalog(entries) {
  const ids = new Map();
  for (const row of entries) {
    const { id, keys, inputs, regime } = row;
    if (![row.id, row.label, row.unit, row.domain, row.source, row.review, regime].every(
      value => typeof value === 'string' && value.trim().length > 0
    )) throw new Error('Definición incompleta');
    if (!/^[a-z]+\.[a-z][a-zA-Z]*$/.test(id) || ids.has(id)) throw new Error('Identificador inválido o repetido ' + id);
    if (!Object.hasOwn(regimes, regime)) throw new Error('Comportamiento desconocido ' + id);
    if (!Array.isArray(keys) || keys[0] !== 'world' || keys[1] !== 'account' ||
        keys.some(k => typeof k !== 'string' || !/^[a-z][A-Za-z]*$/.test(k)) ||
        new Set(keys).size !== keys.length) throw new Error('Clave incompleta o repetida ' + id);
    if (!Array.isArray(inputs) || (regime === 'derived') !== (inputs.length > 0) ||
        new Set(inputs).size !== inputs.length) throw new Error('Entradas incorrectas ' + id);
    ids.set(id, row);
  }
  const done = new Set(), visiting = new Set();
  function visit(id) {
    if (done.has(id)) return;
    if (!ids.has(id)) throw new Error('Referencia ausente ' + id);
    if (visiting.has(id)) throw new Error('Dependencia circular ' + id);
    visiting.add(id);
    for (const dep of ids.get(id).inputs) visit(dep);
    visiting.delete(id);
    done.add(id);
  }
  if (!ids.size) throw new Error('Catálogo vacío');
  for (const id of ids.keys()) visit(id);
  return ids.size;
}
validateCatalog(catalog);
const byId = new Map(catalog.map(row => [row.id, row]));
export function describe(id) {
  return byId.get(id) ?? null;
}

// Referencias de tipos, sin inventar entidades ni copiar el valor de un campo.
// Las entradas de distintas dimensiones se relacionan después por recurso,
// ciudad, movimiento y momento. Este grafo solo describe dependencias de cálculo.
export function affectedTypes(id) {
  if (!describe(id)) throw new RangeError('Variable desconocida');
  const touched = new Set([id]);
  for (const field of touched) {
    for (const row of catalog) if (row.inputs.includes(field)) touched.add(row.id);
  }
  return [...touched].slice(1);
}

// Un nombre del parte de ciudad puede designar un escalar, un conjunto o un
// mapa por recurso. Este diccionario clasifica nombres. No importa valores.
const cityFields = new Map([
  ['name', 'city.name'], ['coordinates', 'city.location'], ['capital', 'city.capital'],
  ['island_resource', 'island.luxury'], ['population', 'population.total'],
  ['satisfaction', 'population.satisfaction'], ['corruption_pct', 'population.corruption'],
  ['wine_consumption_per_hour', 'wine.consumption'],
  ['buildings', 'building.level'], ['capacity', 'resource.capacity'],
  ['protected', 'resource.protected']
]);

export function classifyCityField(path) {
  if (typeof path !== 'string') return { status: 'unclassified' };
  const id = cityFields.get(path);
  if (id) return { status: ['buildings', 'capacity', 'protected'].includes(path) ?
    'collection' : 'field', id };
  const [family, resource, ...rest] = path.split('.');
  if (rest.length || !resources.includes(resource)) return { status: 'unclassified' };
  if (family === 'stocks') return { status: 'field', id: 'resource.stock', resource };
  if (family === 'production_per_hour') return { status: 'field', id: 'resource.production', resource };
  return { status: 'unclassified' };
}

// Se clasifica una desviación previamente detectada. La magnitud del error no
// identifica al autor. Una pista vinculada exige revisión de su procedencia.
// El llamante aporta solo señales del mismo intervalo, entidad y material.
const signals = new Set(['player_notice', 'manual_record', 'open_attempt', 'conflicting_evidence']);
export function classifyDiscrepancy(evidence = []) {
  if (!Array.isArray(evidence) || evidence.some(key => !signals.has(key))) {
    throw new TypeError('Señal desconocida');
  }
  const facts = new Set(evidence);
  const manual = facts.has('manual_record') || facts.has('player_notice');
  let status = 'unexplained';
  if (facts.has('conflicting_evidence') || (manual && facts.has('open_attempt'))) status = 'ambiguous';
  else if (facts.has('manual_record')) status = 'manual_supported';
  else if (facts.has('player_notice')) status = 'manual_reported';
  else if (facts.has('open_attempt')) status = 'attempt_unresolved';
  return { status, useForRateCalibration: false };
}
