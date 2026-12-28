// Adaptadores de solo lectura. Reciben una proyección del DOM visible, nunca
// el documento entero. La capa de navegación debe acreditar la actualización.
import {resources} from './catalog.mjs';
import {key} from './observations.mjs';
import {utc} from './wine.mjs';

export const labels = Object.freeze({wood:'Madera', wine:'Vino', marble:'Mármol', crystal:'Cristal', sulfur:'Azufre'});
const clean = s => String(s).replace(/[\u200e\u200f\u2066-\u2069]/g, '').trim();
export function amount(raw, rate = false) {
  if (raw == null) return null;
  if (typeof raw !== 'string' && typeof raw !== 'number') throw new TypeError('Cantidad no numérica');
  let s = clean(raw);
  if (!s || /^[-–—]$/.test(s)) return null;
  if (rate) s = s.replace(/\s*\/h$/, '');
  if (!/^(?:\d+|\d{1,3}(?:[.\s]\d{3})+)$/.test(s)) throw new TypeError('Cantidad no exacta');
  const n = Number(s.replace(/[.\s]/g, ''));
  if (!Number.isSafeInteger(n)) throw new RangeError('Cantidad fuera de rango');
  return n;
}
// Proyección de filas visibles en español. Los identificadores proceden de
// los enlaces de cada ciudad. Nunca se emparejan nombres por orden de fila.
export function empireRows({headers, body}, resource) {
  const column = label => {
    const names = headers.map(s => clean(s).toLowerCase());
    const i = names.indexOf(label);
    if (i <= 0 || names.lastIndexOf(label) !== i) throw new Error('Columna ausente o duplicada');
    return i;
  };
  const stock = column('en el depósito'), production = column('producción');
  const wine = resource === 'wine', consumption = wine ? column('consumo') : null;
  if (!resources.includes(resource) || (!wine && headers.some(x => clean(x).toLowerCase() === 'consumo')))
    throw new Error('Cabecera incompatible');
  const rows = [], controls = {};
  for (const {cityId,cells} of body) {
    if (cityId != null) {
      if (cells.length <= Math.max(stock,production,consumption ?? 0)) throw new Error('Fila cortada');
      rows.push({cityId:key(cityId),stock:cells[stock],production:cells[production],
        consumption:wine ? cells[consumption] : null});
    } else {
      const label = clean(cells[0]);
      const kind = label === 'Total' ? 'total' : label === 'Transportes de bienes' ? 'transit' : null;
      if (!kind || Object.hasOwn(controls,kind)) throw new Error('Fila no identificada');
      controls[kind] = cells[stock];
    }
  }
  return {rows,...controls};
}
function envelope(input, source) {
  const {worldId, accountId, captureId, recordedAt} = input;
  return {worldId:key(worldId), accountId:key(accountId), source, captureId:key(captureId),
    recordedAt:utc(recordedAt), cities:[]};
}
function add(page, row, name, resource, raw, at) {
  const value = amount(raw, name.endsWith('_per_hour'));
  if (value === null) return;
  if (utc(at) > page.recordedAt) throw new RangeError('Hora de campo futura');
  const path = resource ? name + '.' + resource : name;
  if (Object.hasOwn(row.field_times,path)) throw new Error('Campo repetido');
  row.field_times[path] = at;
  if (resource) (row[name] ??= {})[resource] = value;
  else row[name] = value;
}
function signature(rows) {
  return JSON.stringify(rows.map(r => [key(r.cityId), amount(r.stock), amount(r.production,true),
    amount(r.consumption,true)]).sort((a,b) => a[0].localeCompare(b[0])));
}

// requested = clave interna. selected = rótulo visible. En un cambio de
// filtro se exige además sustituir el cuerpo anterior, sin contar temporizadores.
export function materialPage(input) {
  const {requested:r, selected, rows, observedAt, switched, previousRows} = input;
  if (!resources.includes(r) || clean(selected) !== labels[r] || input.settled !== true ||
      typeof switched !== 'boolean' || !Array.isArray(rows) || !rows.length)
    throw new Error('Tabla sin verificar');
  if (switched && (!Array.isArray(previousRows) || !previousRows.length || signature(previousRows) === signature(rows)))
    throw new Error('Sin prueba de renovación de las filas');
  const page = envelope(input, 'material.' + r);
  const seen = new Set();
  for (const raw of rows) {
    const id = key(raw.cityId);
    if (seen.has(id)) throw new Error('Ciudad repetida');
    seen.add(id);
    const city = {id,field_times:{}};
    // Una celda retenida conserva su hora anterior. null explícito indica
    // que el lector no puede fecharla y debe omitirla.
    const time = name => Object.hasOwn(raw,name) ? raw[name] : observedAt;
    if (time('stockAt') !== null) add(page,city,'stocks',r,raw.stock,time('stockAt'));
    if (time('productionAt') !== null) add(page,city,'production_per_hour',r,raw.production,time('productionAt'));
    if (r === 'wine') {
      if (time('consumptionAt') !== null)
        add(page,city,'wine_consumption_per_hour',null,raw.consumption,time('consumptionAt'));
    }
    else if (amount(raw.consumption,true) != null) throw new Error('Columna de vino inesperada');
    if (Object.keys(city.field_times).length) page.cities.push(city);
  }
  // Estas filas se usan exclusivamente como control. Un desfase exige revisar
  // el cuerpo de la tabla. No se genera un evento ni se distribuye el total.
  const total = amount(input.total), transit = amount(input.transit);
  const stocks = rows.map(x => amount(x.stock));
  if (total !== null && transit !== null && stocks.every(v => v !== null)) {
    const sum = stocks.reduce((a,b) => a + b, transit);
    if (!Number.isSafeInteger(sum) || sum !== total) throw new Error('Total incoherente');
  }
  if (!page.cities.length) throw new Error('Tabla vacía');
  return page;
}

// Una misma visita permite capturar la cabecera y varias ayudas. Cada ayuda
// lleva su propio instante. No se reutiliza el reloj al releer una vista vieja.
export function cityPage(input) {
  const id = key(input.cityId);
  if (input.activeCityId !== id || input.settled !== true) throw new Error('Ciudad sin verificar');
  const page = envelope(input, 'city.header');
  const city = {id,field_times:{}};
  for (const cell of input.cells) {
    const r = cell.icon === 'glass' ? 'crystal' : cell.icon;
    if (!resources.includes(r)) throw new TypeError('Icono desconocido');
    if (cell.stockAt !== null) add(page,city,'stocks',r,cell.stock,cell.stockAt ?? cell.observedAt);
    if (cell.tooltip) {
      const t = cell.tooltip;
      if (clean(t.label) !== labels[r] || t.cityId !== id) throw new Error('Ayuda de otra serie');
      add(page,city,'capacity',r,t.capacity,t.observedAt);
      add(page,city,'production_per_hour',r,t.production,t.observedAt);
      if (r === 'wine') add(page,city,'wine_consumption_per_hour',null,t.consumption,t.observedAt);
    }
  }
  if (!Object.keys(city.field_times).length) throw new Error('Cabecera vacía');
  page.cities.push(city);
  return page;
}
