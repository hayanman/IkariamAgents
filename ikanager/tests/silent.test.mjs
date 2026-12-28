import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resources} from '../src/catalog.mjs';
import {labels} from '../src/readings.mjs';
import {openLedger} from '../src/store.mjs';
import {createCollector} from '../src/collector.mjs';
import {detect} from '../src/silent.mjs';

const scope={host:'ejemplo.invalid',player:'Ejemplo'};
const account={accountId:'prueba',worldId:'mundo'};
const cityIds=['10','20','30','40'];
const cities=['Valle','Costa','Puerto','Bosque'];
const lookup=fn=>Object.fromEntries(cityIds.map((id,i)=>[id,fn(i)]));
const p={account,binding:scope,cityIds,cityNames:lookup(i=>cities[i]),ageLimitSeconds:86400,
  productionByCity:lookup(i=>['wood',i===0?'wine':'marble'])};
const utc=t=>'2025-01-03T'+t+'Z',clock=t=>'03.01.2025 '+t+' CET';
const knownAt=utc('09:05:00'),received=utc('09:30:00');
const openings=cityIds.flatMap(cityId=>resources.map((resource,i)=>({cityId,resource,
  at:utc('09:00:00'),recordedAt:utc('09:01:00'),units:1000+100*i,production:0,consumption:0})));
const ledger={...account,knownAt,movements:[],cases:[],pendingSessions:[]};
const base={account,binding:scope,openings,ledger,knownAt};
const route={originId:'10',destinationId:'20',cargo:{wood:400}};
const trip={origin:'Valle',target:'Costa (Ejemplo )',rowKey:'eta12',mission:'Transporte (en marcha)',
  labels:['400 Madera'],capacity:'400/500',ships:'1',eta:'6m 15s'};
function sample(resource,i=0,time='10:20:00') {
  const units=1000+100*resources.indexOf(resource);
  return {proof:i?'filter':'opened',report:{clock:clock(time),label:labels[resource],
    total:String(4*units),exact:null,transit:'0',rows:cityIds.map(id=>[id,String(units),
      p.productionByCity[id].includes(resource)?'0/h':'-',...resource==='wine'?['0/h']:[]])}};
}
function fixture() {
  const observed={v:1,scope,samples:resources.map((r,i)=>sample(r,i))};
  const fleet={scope,report:{clock:clock('10:15:00'),ships:'3 (3)',empty:'Sin transportes',rows:[]}};
  const advisor={scope,clock:clock('10:16:00'),rows:[]};
  const buildings={scope,clock:clock('10:22:00'),buildings:[{heads:['Museo'],
    cities:cities.map(name=>[name,['3',false,null]])}]};
  const census={scope,clock:clock('10:23:00'),rows:cities.map(name=>[name,'500/900','400','0','0','150',
    '160/120','20/40','0/5','4/8'])};
  return {observed,fleet,advisor,buildings,census};
}
function active() {
  const i=fixture(),wood=i.observed.samples[0].report;
  wood.rows[0][1]='600';wood.transit='400';
  i.fleet.report={clock:clock('10:15:00'),ships:'2 (3)',rows:[{...trip}]};
  return i;
}
const run=(input,over={})=>detect(p,{...base,...over},input,received);
function later(input,prior) {
  const copy=structuredClone(input);
  const next=prior.advisor.at>received;
  const knownAt=next?utc('09:41:00'):received;
  for(const item of [copy.advisor,copy.buildings,copy.census,copy.fleet.report,
    ...copy.observed.samples.map(s=>s.report)]) item.clock=clock(next?'10:50:00':'10:40:00');
  return detect(p,{...base,prior,knownAt,ledger:{...ledger,knownAt}},copy,utc(next?'09:51:00':'09:41:00'));
}
const arrival='Mercancías Valle 03.01.2025 10:12 Tu flota mercante de Valle ha llegado a Costa y ha traído los siguientes bienes: 400 Madera';

test('Un corte estable no prueba presencia ni ausencia del jugador',()=>{
  const r=run(fixture());
  assert.equal(r.brief.estado,'no_positive_evidence');
  assert.equal(r.brief.autor,null);
  assert.equal(r.refs.census.rows.length,16);
  assert.equal(r.refs.census.rows[0].assigned,160);
  assert.equal(r.brief.revisarEnvios,false);
});
test('Una observación oportunista parcial solo evalúa lo que ha visto',()=>{
  const i=fixture(); i.observed.samples=[sample('sulfur')];
  const r=run({observed:i.observed});
  assert.equal(r.brief.estado,'partial');
  assert.equal(r.eco.series.length,4);
  assert(r.brief.sinVer.includes('materials'));
});
test('Sin aviso se solicita flota a partir del saldo y solo se propone una salida tras corroborarla',()=>{
  const i=active();
  const raw=run({observed:i.observed});
  assert.equal(raw.brief.transportesNuevos,0);
  assert(raw.brief.siguiente.includes('merchant'));
  const r=run(i);
  assert.equal(r.brief.estado,'outside_likely');
  assert.equal(r.trips[0].covered[0].residual,0);
  assert.equal(r.brief.autor,null);
  assert.equal(r.brief.pendientes,0);
  assert.equal(later(i,r.refs).trips[0].status,'known');
});
test('La coincidencia exige saldo, carga y tránsito compatibles',()=>{
  const i=active(),wood=i.observed.samples[0].report;
  wood.transit='399';wood.total='3999';
  assert(run(i).issues.includes('transit_mismatch'));
  assert.equal(run(i).brief.transportesNuevos,0);
  wood.transit='400';wood.rows[0][1]='700';wood.total='4100';
  assert.equal(run(i).trips[0].status,'unattributed');
});
test('Un intento, un aviso, una misión conocida o un identificador reutilizado cambian el dictamen',()=>{
  const i=active();
  const r=run(i,{ledger:{...ledger,cases:[{kind:'attempt',status:'pending',routes:[route]}]}});
  assert.equal(r.trips[0].status,'possible_attempt');
  assert.equal(run(i,{ledger:{...ledger,pendingSessions:[['player','s']]}}).brief.transportesNuevos,0);
  const old={movementId:'merchant:eta12',routes:[route],conflicts:[]};
  const known=m=>run(i,{ledger:{...ledger,movements:[m]}}).trips[0].status;
  assert.equal(known(old),'known');
  assert.equal(known({...old,receipt:{by:utc('09:00:00')}}),'conflict');
  assert.equal(known({...old,movementId:'merchant:eta999'}),'ambiguous');
});
test('Los regresos o la falta de confirmación de flota vacía no acreditan una salida',()=>{
  const i=fixture();
  i.fleet.report.rows=[{...trip,mission:'Regreso'}];
  i.fleet.report.ships='2 (3)';
  assert(run(i).issues.includes('unclassified_ships'));
  assert.equal(run(i).trips.length,0);
  i.fleet.report.rows=[];
  assert.throws(()=>run(i));
});
test('Una recepción entre dos consultas necesita la diferencia en ambos extremos',()=>{
  const i=fixture(),wood=i.observed.samples[0].report;
  i.advisor.rows=[arrival];
  assert.equal(run(i).brief.transportesNuevos,0);
  wood.rows[0][1]='600';wood.rows[1][1]='1400';
  const r=run(i);
  assert.equal(r.brief.transportesNuevos,1);
  assert.equal(r.brief.pendientes,0);
  assert.equal(r.trips.length,0);
  const old={routes:[route],movementId:'x',conflicts:[]};
  assert.equal(run(i,{ledger:{...ledger,movements:[old]}}).brief.transportesNuevos,0);
  i.advisor.rows.push(arrival);
  assert.equal(run(i).brief.transportesNuevos,0);
});
test('No sumar dos veces un movimiento que cambia de fuente durante el barrido',()=>{
  const i=active();i.advisor.rows=[arrival];
  const r=run(i);
  assert(r.issues.includes('overlapping_trip'));
  assert.equal(r.brief.transportesNuevos,0);
});
test('La hora de finalización y los saqueos no identifican una orden manual',()=>{
  const i=fixture();
  const notice='Producción Costa 03.01.2025 10:12 ¡Tu edificio Museo ha sido ampliado al nivel 3!';
  i.advisor.rows=[notice,'Milicia Valle 03.01.2025 10:14 Un ejército ha atacado y saqueado la ciudad'];
  const r=run(i);
  assert.deepEqual(r.refs.advisor.events.map(e=>e.kind),['completed','raid']);
  assert.equal(r.brief.transportesNuevos,0);
  assert.equal(later(i,r.refs).brief.avisosNuevos,0);
  i.advisor.rows=[notice.replace('10:12','10:00')];
  assert(run(i).issues.includes('minute_overlap'));
  i.advisor.rows=[notice.replace('10:12','10:45')];
  assert.throws(()=>run(i));
});
test('Un cambio de trabajadores es distinto de un cambio de capacidad',()=>{
  const old=run(fixture()).refs,i=fixture();
  i.census.rows[0][8]='0/12';
  assert.equal(later(i,old).changes.length,0);
  i.census.rows[0][8]='8/12';
  const [change]=later(i,old).changes;
  assert.deepEqual([change.role,change.before,change.after],['scientists',0,8]);
  i.census.rows[1][0]='Valle';
  assert.throws(()=>run(i));
});
test('Primera referencia, contador normal, desaparición y cambio de nivel se distinguen',()=>{
  const i=fixture(),old=run(i).refs,c=i.buildings.buildings[0].cities[1];
  c[1]=['3 (2h 4m)',true,null];
  assert.equal(run(i).changes.length,0);
  const start=later(i,old);
  assert.equal(start.changes[0].kind,'work_visible_since');
  c[1]=['3 (1h 2m)',true,null];
  assert.equal(later(i,start.refs).changes.length,0);
  c[1]=['3',false,null];
  assert.equal(later(i,start.refs).changes[0].kind,'timer_disappeared');
  c[1]=['4',false,null];
  assert.equal(later(i,start.refs).changes[0].kind,'building_changed');
});
test('Las tasas observadas generan comprobaciones dirigidas aunque el saldo coincida',()=>{
  const i=fixture();
  i.observed.samples[0].report.rows[0][2]='50/h';
  i.observed.samples[1].report.rows[0][3]='40/h';
  const r=run({observed:i.observed});
  assert.deepEqual(r.changes.map(v=>v.kind),['production_changed','consumption_changed']);
  assert(r.brief.siguiente.includes('citizens'));
  assert(r.brief.siguiente.includes('material:wine'));
});
test('El desfase común de vino conserva los errores y no encubre una retirada grande',()=>{
  const i=fixture(),wine=i.observed.samples[1].report;
  const items=openings.map(o=>o.resource==='wine'?{...o,consumption:120}:o);
  wine.rows.forEach(v=>v[3]='120/h');
  const r=run(i,{openings:items});
  assert(r.eco.common);
  assert.equal(r.brief.fueraDeMargen,4);
  assert.equal(r.brief.pendientes,0);
  wine.rows[0][1]='700';wine.total='4000';
  assert.equal(run(i,{openings:items}).brief.pendientes,1);
});
test('Un saldo aislado nunca se etiqueta como transferencia ni como autor',()=>{
  const i=fixture(),r=i.observed.samples.at(-1).report;
  r.rows[0][1]='700';r.total='4900';
  const z=run(i);
  assert.equal(z.brief.pendientes,1);assert.equal(z.brief.autor,null);
  assert.equal(z.brief.transportesNuevos,0);
});
test('Rechazar informe retenido, ámbito distinto, campos futuros y producción ausente',()=>{
  for(const name of ['observed','advisor','census','buildings','fleet']) {
    const i=fixture();i[name].scope={...scope,player:'Ajeno'};
    assert.throws(()=>run(i));
  }
  const i=fixture();
  i.observed.samples[0].proof='retained';assert.throws(()=>run(i));
  i.observed.samples[0].proof='opened';i.fleet.report.clock=clock('10:32:00');
  assert.throws(()=>run(i));
  i.fleet.report.clock=clock('10:15:00');i.observed.samples[0].report.rows[0][2]='-';
  assert.throws(()=>run(i));
});

function seed(db) {
  for(const cityId of cityIds)db.saveCity({...account,cityId,name:p.cityNames[cityId]});
  const entries=resources.map((r,i)=>({...account,...sample(r,i,'10:00:00'),
    view:'material:'+r,revision:'initial',observedAt:utc('09:00:00'),recordedAt:utc('09:01:00'),settled:true}));
  entries.forEach((s,i)=>s.previous=entries[i-1]?.report);
  createCollector(db,p).captureBatch(entries);
}
test('El registro de detección no crea avisos de jugador, abonos ni cargos',t=>{
  const l=openLedger(':memory:');t.after(()=>l.close());seed(l);
  const i=active(),a=l.watch.record(p,knownAt,i,received),b=l.watch.record(p,knownAt,i,received);
  assert.equal(a.inserted,1);assert.equal(b.inserted,0);assert.equal(b.batch.inserted,0);
  assert.equal(l.shipments.review(account,received).evidenceCount,0);
  assert.equal(l.watch.history(account,knownAt).pending.length,0);
  assert.equal(l.watch.history(account,received).pending.length,1);
  assert.equal(l.watch.review(account,a.result.at,received,'Fuente verificada'),1);
  assert.equal(l.watch.review(account,a.result.at,received,'Fuente verificada'),0);
  assert.equal(l.watch.history(account,received).pending.length,0);
  assert.throws(()=>l.watch.review(account,a.result.at,received,'Otra conclusión'));
});
test('Una colisión al final del lote revierte incluso el filtro ya validado',t=>{
  const l=openLedger(':memory:');t.after(()=>l.close());seed(l);
  l.watch.record(p,knownAt,fixture(),received);
  const i=fixture();
  i.observed.samples[0].report.clock=clock('10:18:00');i.census.rows[0][6]='120/120';
  assert.throws(()=>l.watch.record(p,knownAt,i,received),/Colisión/);
  const history=l.observations.history({...account,cityId:'10'},'stocks.wood',received);
  assert.equal(history.length,2);
});
test('Un aviso que llegó entre la apertura y la lectura obliga a reevaluar',t=>{
  const l=openLedger(':memory:');t.after(()=>l.close());seed(l);
  l.shipments.ingest(account,[{source:'player',kind:'session',activity:'shipments',
    evidenceId:'n',observedAt:utc('09:10:00'),recordedAt:utc('09:12:00')}]);
  assert.throws(()=>l.watch.record(p,knownAt,active(),received),/registro/);
  assert.equal(l.watch.history(account,received).latest,undefined);
});
test('Una copia anterior acepta la ampliación y se recupera sin perder la revisión pendiente',t=>{
  const root=mkdtempSync(join(tmpdir(),'watch-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const slot='Ikanager-Prueba',repo=join(root,'store'),seedName=slot+'-prueba.zip';
  const script=fileURLToPath(new URL('../bin/session.py',import.meta.url));
  const run=(...args)=>JSON.parse(execFileSync('python3',[script,...args,'--folder',repo],{encoding:'utf8'}));
  mkdirSync(repo);
  const origin=join(root,'estado.sqlite'),session=join(root,'one'),next=join(root,'two');
  const l=openLedger(origin);seed(l);l.close();
  writeFileSync(join(root,'perfil.json'),JSON.stringify(p));
  execFileSync('python3',['-c',"import zipfile,sys\nwith zipfile.ZipFile(sys.argv[1],'x') as z:\n z.write('estado.sqlite')\n z.write('perfil.json')",join(repo,seedName)],{cwd:root});
  run('start',slot,session,'--seed',seedName);
  run('save',session);
  run('start',slot,next);
  const db=openLedger(join(next,'estado.sqlite'));
  db.watch.record(p,knownAt,active(),received);
  db.close();assert.equal(run('save',next).copia,2);
  const restore=join(root,'three');
  const receipt=run('start',slot,restore);
  assert.equal(receipt.revisarEnvios,true);
  assert.equal(receipt.revisionesPendientes,1);
  const fresh=new DatabaseSync(join(restore,'estado.sqlite'),{readOnly:true});
  assert.equal(fresh.prepare('SELECT count(*) n FROM silent_scans').get().n,1);
  fresh.close();
  assert.equal(JSON.parse(readFileSync(join(restore,'sesion.json'))).mode,'current');
});

test('Una referencia futura no puede identificar un cambio anterior',()=>{
  const i=fixture(),prior=run(i).refs;
  assert.throws(()=>run(i,{prior:{census:prior.census}}));
  assert.throws(()=>run(i,{prior:{buildings:prior.buildings}}));
});
test('Una salida anterior sin saldo posterior impide atribuir una nueva intervención',()=>{
  const effects=[{cityId:'10',resource:'wood',by:utc('09:03:00')}];
  const r=run(active(),{ledger:{...ledger,effects}});
  assert.equal(r.brief.transportesNuevos,0);
  assert(r.issues.includes('uncovered_effect'));
});

function atPort(over={}) {
  return {...trip,mission:'Transporte (En proceso de carga)',eta:'2m 15s (En proceso de carga)',...over};
}

test('El muelle reserva barcos y mercancía sin acreditar que hayan zarpado',()=>{
  const i=active();
  i.fleet.report.rows=[atPort()];
  const r=run(i),f=r.refs.fleet;
  assert.deepEqual([r.brief.enMarcha,r.brief.enCarga,r.brief.transportesNuevos],[0,1,0]);
  assert.deepEqual([f.assigned,f.loadingShips,f.free,f.unclassified],[0,1,2,0]);
  assert.deepEqual(f.loadingTotals,{wood:400});
  assert.deepEqual(f.movements,[]);
  assert.equal(f.loading[0].loadingUntil,utc('09:17:15'));
  assert.equal(f.loading[0].due,undefined);
  assert.equal(r.brief.autor,null);
  assert(r.brief.revisarEnvios);
  assert.deepEqual(r.issues,['loading_in_progress']);
  assert.equal(later(active(),r.refs).trips[0].status,'seen_loading');
});

test('Mezclar fases exige que cuadren todos los barcos, identidades y mercancías',()=>{
  const i=active(),wood=i.observed.samples[0].report,report=i.fleet.report;
  report.ships='1 (3)';
  report.rows.push(atPort({rowKey:'eta24'}));
  wood.rows[0][1]='200';wood.transit='800';
  const r=run(i);
  assert.deepEqual([r.brief.enMarcha,r.brief.enCarga,r.brief.llegadas],[1,1,0]);
  assert.equal(r.brief.transportesNuevos,0);
  assert.deepEqual(r.issues,['loading_in_progress']);
  wood.rows[0][1]='201';wood.transit='799';
  assert(run(i).issues.includes('transit_mismatch'));
  for(const change of [{rowKey:'eta12'},{ships:'2'},{capacity:'300/500'},
                      {target:'Costa (Otro )'},{eta:'5m 10s'}]) {
    report.rows[1]=atPort({rowKey:'eta24',...change});
    assert.throws(()=>run(i));
  }
});

test('Una llegada que coincide con una fila en carga conserva la duda',()=>{
  const i=active();i.fleet.report.rows=[atPort()];i.advisor.rows=[arrival];
  const r=run(i);
  assert(r.issues.includes('overlapping_trip'));
  assert.equal(r.brief.llegadas,1);
  assert.equal(r.brief.transportesNuevos,0);
});

test('Medianoche conserva el día correcto y unifica dos formatos del mismo aviso',()=>{
  const i=fixture();
  const nearly='2025-01-03T22:59:00Z',when='2025-01-03T23:15:00Z';
  for(const item of [i.advisor,i.buildings,i.census,i.fleet.report,...i.observed.samples.map(s=>s.report)])
    item.clock='04.01.2025 0:13:00 CET';
  i.advisor.rows=[arrival.replace('03.01.2025 10:12','04.01.2025 0:08'),
    arrival.replace('03.01.2025 10:12','04.01.2025 00:08'),
    'Producción Costa 04.01.2025 0:04 ¡Tu edificio Museo ha sido ampliado al nivel 3!',
    'Mercancías Costa 04.01.2025 0:12 Tu ciudad ha recibido 100 por la bonificación diaría del nivel 3.'];
  const r=detect(p,{...base,knownAt:nearly,ledger:{...ledger,knownAt:nearly},advisorSince:nearly},i,when);
  assert.equal(r.at,'2025-01-03T23:13:00Z');
  assert.equal(r.refs.advisor.events[0].minute,'2025-01-03T23:08:00Z');
  assert.deepEqual(r.refs.advisor.events.map(e=>e.kind),['arrival','completed','daily_bonus']);
  assert.deepEqual(r.issues,['duplicate_advisor_row']);
  assert.equal(r.brief.llegadas,1);
  assert.equal(r.brief.transportesNuevos,0);
});

test('Una taberna que pasa a cero se señala aunque tenga vino y sin inferir su causa',()=>{
  const i=fixture();
  const prior=openings.map(o=>o.cityId==='10' && o.resource==='wine'?{...o,consumption:60}:o);
  const control=run({observed:i.observed},{openings:prior});
  assert.equal(control.brief.tabernasEnCero,1);
  assert(control.brief.siguiente.includes('citizens'));
  assert(control.brief.siguiente.includes('material:wine'));
  assert.equal(control.brief.autor,null);
  assert.equal(control.brief.transportesNuevos,0);
  assert.equal(run(i).brief.tabernasEnCero,undefined);
  i.observed.samples.find(s=>s.report.label==='Vino').report.rows[0][3]='60/h';
  assert.equal(run(i).brief.tabernasEnCero,undefined);
});
