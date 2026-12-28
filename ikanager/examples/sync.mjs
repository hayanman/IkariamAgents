import {openLedger} from '../src/store.mjs';
import {sources,coverage} from '../src/sources.mjs';
import {chooseViews} from '../src/views.mjs';
import {labels,materialPage} from '../src/readings.mjs';
import {brief,groupWindows,inventory,syncRound} from '../src/sync.mjs';

const cityIds = [...'ABCDEFGHI'], account = {worldId:'demo',accountId:'prueba'};
const at = m => new Date(Date.parse('2026-01-01T10:00:00Z') + m*60000).toISOString().replace('.000Z','Z');

function render() {
  const scope = {empire:'Imperio',city:'Ciudad',inline:'En la página',resource:'Un material'};
  const ref = ids => ids.map(x => '`'+x+'`').join(', ') || '—';
  const lines = ['# H1.5.5 · Catálogo de fuentes','',
    'Generado con [el ejemplo](../examples/sync.mjs) desde [las definiciones](../src/sources.mjs). ' +
    'Vistas comprobadas en una sesión de lectura de la interfaz española. La disponibilidad puede cambiar por cuenta y versión. ' +
    'Las columnas de indicios requieren contraste. Las vistas marcadas con † solo se usan si consta acceso.','',
    '| Vista | Alcance | Tipos con información visible | Indicios | Límites |','|---|---|---|---|---|'];
  for (const s of sources) lines.push('| '+[s.label+(s.premium?' †':''),scope[s.scope],ref(s.offers),
    ref(s.hints),s.notes].join(' | ')+' |');
  lines.push('','## Cobertura respecto a H1.5.1','',
    'Se cuenta una vez cada tipo del [diccionario](variables.md). Una columna visible puede carecer de valor en algunas filas. ' +
    'La [guía](sincronizacion.md) detalla qué datos se incorporan a SQLite y cómo se decide la siguiente lectura.');
  const groups = Object.groupBy(coverage(),e => e.state);
  for (const [k,name] of Object.entries({visible:'Con fuente directa',partial:'Solo indicios',local:'Internos o derivados',
    unverified:'Pendientes de verificación'})) {
    const ids = groups[k].map(x => x.id);
    lines.push('','### '+name+' · '+ids.length,'',ref(ids));
  }
  return lines.join('\n');
}

function demo() {
  const db = openLedger(':memory:');
  try {
    for (const cityId of cityIds) db.saveCity({...account,cityId,name:'Ciudad '+cityId});
    const goals = inventory(cityIds);
    const variants = {
      'Inventario con informe':{goals,premium:true},
      'Inventario sin informe':{goals},
      'Vino del imperio':{goals:goals.filter(g => g.resource === 'wine' || g.field === 'wine.consumption'),premium:true},
      'Puerto ya abierto':{goals:goals.filter(g => g.cityId === 'A'),open:'port:A',premium:true}
    };
    for (const [label,opts] of Object.entries(variants)) {
      const plan = chooseViews({cityIds,...opts});
      console.log(label,plan.opens,plan.views.map(v => v.id).join(', '));
    }
    const round = syncRound(db,{account,cityIds,knownAt:at(0),premium:true});
    let previousRows;
    for (let m=0; m<5; m++) {
      const plan = round.plan({now:at(m)});
      console.log('Siguiente paso',brief(plan));
      const {id,resource:r} = plan.views[0];
      const rows = cityIds.map((cityId,i) => ({cityId,stock:1000+100*m+i,
        production:m === 0 && i > 1 ? '-' : '100/h',consumption:r === 'wine'?'60/h':null}));
      const page = materialPage({...account,settled:true,requested:r,selected:labels[r],
        switched:m>0,previousRows,rows,captureId:'c'+m,observedAt:at(m),recordedAt:at(m)});
      db.observations.capture(account,page);
      round.attempted(id);
      previousRows = rows;
    }
    const result = round.plan({now:at(5)});
    console.log('Inventario verificado desde',result.completedAt,'pendientes',result.remainingDaily);
    const windows = [{field:'resource.stock',resource:'wine',cityId:'B',from:at(30),by:at(60)},
      {field:'fleet.free',from:at(45),by:at(75)}];
    console.log('Plazo compartido',groupWindows(windows,at(5)));
  } finally {db.close();}
}

if (process.argv[2] === '--markdown') console.log(render());
else if (process.argv[2] === '--json') console.log(JSON.stringify({version:1,sources,coverage:coverage()}));
else demo();
