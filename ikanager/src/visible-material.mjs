// H1.5.5 · Lector del informe español ya visible y validación fuera del navegador.
import {amount, materialPage} from './readings.mjs';
import {utc} from './wine.mjs';

// Función autónoma para evaluar sobre la página actual. No cambia el filtro,
// abre conexiones, lee enlaces de sesión ni incluye nombres o HTML en la salida.
export function readVisibleMaterial(root = document) {
  const visible = e => !!e && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
  const value = e => visible(e) ? e.innerText.replace(/[\u2066-\u2069\s]/g,'') : null;
  const table = root.querySelector('#resourceOverview table');
  const filter = root.querySelector('#typeSelector');
  const clock = root.querySelector('#GF_toolbar .serverTime a') ?? root.querySelector('.serverTime a');
  if (!visible(table) || !visible(filter) || !visible(clock)) throw new Error('Informe no visible');
  const label = filter.selectedOptions[0]?.textContent.trim();
  const wine = label === 'Vino';
  if (!['Madera','Vino','Mármol','Cristal','Azufre'].includes(label) ||
      !visible(table.querySelector('#js_lvl_column_header')) ||
      visible(table.querySelector('#js_wine_consumption_header')) !== wine) throw new Error('Filtro sin confirmar');
  const rows = [];
  for (const tr of [...table.rows].slice(1)) {
    const id = tr.cells[0]?.id?.match(/^js_city(\d+)_name$/)?.[1];
    if (!id) {
      if (!tr.querySelector('#js_cityUnterwegs_storage, #js_total_storage')) throw new Error('Fila desconocida');
      continue;
    }
    const read = suffix => value(tr.querySelector('#js_city'+id+'_'+suffix));
    rows.push([id,read('storage'),read('production'),...(wine ? [read('consumption')] : [])]);
  }
  const total = table.querySelector('#js_total_storage');
  const tips = [...root.querySelectorAll('.info_tip .infoTip')].filter(visible);
  const exact = table.querySelector('#js_total_storage:hover') && tips.length === 1 ? value(tips[0]) : null;
  return {clock:clock.innerText.trim(),label,rows,transit:value(table.querySelector('#js_cityUnterwegs_storage')),
    total:value(total),exact:exact && /^\d+$/.test(exact) ? exact : null};
}

// Hora de inspección. No acredita por sí sola el instante de los datos.
export function clockUTC(clock) {
  const match = /^(\d\d)\.(\d\d)\.(\d{4}) (\d{1,2}:\d\d:\d\d) (CET|CEST)$/.exec(clock);
  if (!match) throw new Error('Reloj desconocido');
  const [,day,month,year,hms,zone] = match;
  const local = utc(year+'-'+month+'-'+day+'T'+hms.padStart(8,'0')+'Z');
  return new Date(Date.parse(local) - (zone === 'CET' ? 1 : 2)*3600000).toISOString().replace('.000Z','Z');
}

function exactTotal({total,exact}) {
  // La ayuda de un filtro anterior puede seguir visible. Si el total es
  // legible usamos siempre la celda. La ayuda solo sirve para desabreviar.
  const short = /^(\d+),(\d{1,2})M$/.exec(total);
  if (!short) return amount(total);
  const n = amount(exact);
  const unit = 1000000 / 10**short[2].length;
  const center = Number(short[1] + short[2]) * unit;
  if (n === null || Math.abs(n-center) > unit/2) throw new Error('Falta el total exacto compatible');
  return n;
}

function unpack(report,expected) {
  const remaining = new Set(expected);
  if (!remaining.size || remaining.size !== expected.length) throw new Error('Lista de ciudades inválida');
  const rows = report.rows.map(row => {
    const [cityId, stock, production, consumption] = row;
    if (!/^\d+$/.test(cityId) || !remaining.delete(cityId) || row.length !== (report.label === 'Vino' ? 4 : 3)
        || amount(stock) === null) throw new Error('Ciudad o saldo sin comprobar');
    return {cityId,stock,production,consumption};
  });
  if (remaining.size) throw new Error('Informe incompleto');
  return rows;
}

// El llamante confirma el ámbito, la renovación de la tabla y la hora
// acreditada. Una tabla antigua conserva la hora de la captura original.
export function visibleMaterialPage(report,context) {
  const {worldId,accountId,cityIds,captureId,requested,recordedAt,observedAt,settled,switched,previous} = context;
  const readAt = clockUTC(report.clock);
  if (utc(observedAt) > readAt || readAt > utc(recordedAt)) throw new Error('Tiempos incoherentes');
  const rows = unpack(report,cityIds);
  const total = exactTotal(report), transit = amount(report.transit);
  if (total === null || transit === null) throw new Error('Faltan controles del informe');
  const previousRows = switched && previous ? unpack(previous,cityIds) : undefined;
  if (switched && (!previousRows || previous.label === report.label ||
      rows.every(r => amount(r.stock) === amount(previousRows.find(p => p.cityId === r.cityId).stock))))
    throw new Error('No consta el cambio de saldos');
  // materialPage también exige que la suma de las ciudades más la carga
  // coincida exactamente con el total antes de pasar al registro de H1.5.4.
  return materialPage({worldId,accountId,captureId,requested,selected:report.label,rows,
    total,transit,observedAt,recordedAt,settled,switched,previousRows});
}
