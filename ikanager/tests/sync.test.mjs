import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {openLedger} from '../src/store.mjs';
import {catalog,resources} from '../src/catalog.mjs';
import {sources,coverage} from '../src/sources.mjs';
import {amount,cityPage,materialPage,labels,empireRows} from '../src/readings.mjs';
import {chooseViews} from '../src/views.mjs';
import {brief,groupWindows,inventory,syncRound} from '../src/sync.mjs';

const at = m => new Date(Date.parse('2026-01-01T10:00:00Z')+m*60000).toISOString().replace('.000Z','Z');
const cityIds = [...'ABCDEFGHI'], account = {worldId:'mundo',accountId:'prueba'};
const stock = (cityId,resource='wine') => ({field:'resource.stock',resource,cityId});
const req = (field,cityId,resource) => ({field,cityId,resource});
const wine = stock('A'), daily = inventory(cityIds);
const choose = (goals,more={}) => chooseViews({cityIds,goals,premium:true,...more});
const ids = plan => plan.views.map(v=>v.id);
const core = {...account,observedAt:at(0),recordedAt:at(0),captureId:'uno',settled:true};
const table = {...core,requested:'wine',selected:'Vino',switched:false,transit:'500',total:'3 500',
  rows:[{cityId:'A',stock:'2 000',production:'100/h',consumption:'60/h'},
        {cityId:'B',stock:'1 000',production:'-',consumption:'0/h'}]};
const head = {...core,cityId:'A',activeCityId:'A',cells:[{icon:'wine',stock:2000,observedAt:at(0),
  tooltip:{label:'Vino',cityId:'A',capacity:'10.000',consumption:60,production:'100/h',observedAt:at(0)}}]};
function fixture(t) {
  const db = openLedger(':memory:');
  t.after(()=>db.close());
  for (const cityId of cityIds) db.saveCity({...account,cityId,name:'Ciudad '+cityId});
  return db;
}
const round = (db,more={}) => syncRound(db,{account,cityIds,premium:true,knownAt:at(0),...more});

test('fuentes únicas, tipos clasificados y catálogo generado sin divergencias',()=>{
  assert.equal(new Set(sources.map(s=>s.id)).size,sources.length);
  assert.deepEqual(coverage().map(s=>s.id),catalog.map(c=>c.id));
  const run = fileURLToPath(new URL('../examples/sync.mjs',import.meta.url));
  assert.equal(execFileSync(process.execPath,[run,'--markdown'],{encoding:'utf8'}),
    readFileSync(new URL('../docs/fuentes.md',import.meta.url),'utf8'));
  assert.equal(coverage().find(c=>c.id==='movement.receipt').state,'unverified');
  assert.equal(coverage().find(c=>c.id==='wine.coverage').state,'local');
});

test('la agregación y los temporizadores no sustituyen los campos',()=>{
  assert.ok(!sources.find(s=>s.id==='aggregate').offers.length);
  const a=choose([req('movement.receipt'),req('building.finish','A'),req('building.position','A'),req('gold.balance')]);
  assert.equal(a.unsupported.length,4);
  assert.equal(a.opens,0);
  assert.deepEqual(ids(choose([req('building.level','B')])),['city:B']);
  assert.deepEqual(ids(choose([req('resource.capacity','A','marble')])),['city:A']);
});
test('la vista se elige por ámbito y los objetivos iguales se compactan',()=>{
  assert.deepEqual(ids(choose([wine,wine])),['city:A']);
  assert.deepEqual(ids(choose([wine,stock('B')])),['material:wine']);
  assert.deepEqual(ids(choose([wine,stock('A','sulfur')])),['city:A']);
  assert.deepEqual(ids(choose([req('force.present','A')].map(g=>({...g,arm:'navy'})))),['navy']);
  assert.deepEqual(ids(choose([req('population.growth','A'),req('population.growth','B')])),['citizens']);
  assert.deepEqual(ids(choose([req('movement.phase'),req('movement.cargo')])),['merchant']);
});
test('cinco filtros para 54 objetivos con acceso y nueve ciudades sin él',()=>{
  const plan=choose(daily);
  assert.equal(plan.method,'exact');
  assert.equal(plan.opens,5);
  assert.equal(ids(plan)[0],'material:wine');
  assert.equal(plan.views.flatMap(v=>v.targets).length,54);
  assert.deepEqual(new Set(ids(plan)),new Set(resources.map(r=>'material:'+r)));
  const fallback=choose(daily,{premium:false});
  assert.equal(fallback.opens,9);
  assert.ok(fallback.views.every(v=>v.source==='city' && v.hover.includes('wine')));
});
test('aprovecha la cabecera del puerto abierto y las ayudas sin aperturas nuevas',()=>{
  const a=choose([...inventory(['C']),req('resource.capacity','C','crystal')],
    {open:'port:C',budget:0});
  assert.deepEqual(ids(a),['port:C']);
  assert.equal(a.opens,0);
  assert.deepEqual(new Set(a.views[0].hover),new Set(['wine','crystal']));
  assert.equal(choose([wine],{open:'port:B'}).opens,1);
});
test('si faltan vistas se prioriza el dato urgente y se declaran los pendientes',()=>{
  const a=choose([...daily,{...stock('A','sulfur'),urgent:true}],{budget:1});
  assert.equal(a.method,'greedy');
  assert.equal(a.views.length,1);
  assert.equal(a.views[0].id,'material:sulfur');
  assert.equal(a.deferred.length,45);
  assert.equal(choose(daily,{searchLimit:0}).method,'greedy');
  assert.equal(choose(daily,{budget:0}).deferred.length,54);
});
test('contraste exhaustivo de subconjuntos de tres ciudades por tres materiales',()=>{
  const cells=['A','B','C'].flatMap(city=>resources.slice(0,3).map(r=>stock(city,r)));
  const options=[...['A','B','C'].map(c=>g=>g.cityId===c),...resources.slice(0,3).map(r=>g=>g.resource===r)];
  for (let mask=0;mask<512;mask++) {
    const goals=cells.filter((_,i)=>mask & (1<<i));
    let best=6;
    for (let m=0;m<64;m++) {
      const chosen=options.filter((_,i)=>m & (1<<i));
      if (chosen.length<best && goals.every(g=>chosen.some(matches=>matches(g)))) best=chosen.length;
    }
    const plan=chooseViews({cityIds:['A','B','C'],goals,premium:true});
    assert.equal(plan.method,'exact');
    assert.equal(plan.opens,best,'caso '+mask);
    assert.equal(plan.views.flatMap(v=>v.targets).length,goals.length);
  }
});
test('validación de ciudad, recurso, tipo, acceso y presupuesto',()=>{
  for (const bad of [stock('Z'),stock('A','glass'),req('nueva'),req('force.present','A')])
    assert.throws(()=>choose([bad]));
  for (const bad of [{budget:-1},{premium:1},{cityIds:['A','A']}]) assert.throws(()=>choose([wine],bad));
});
test('números españoles, ceros, aisladores y guiones',()=>{
  assert.equal(amount('\u20661\u00a0234\u202f567\u2069'),1234567);
  assert.equal(amount('1.234/h',true),1234);
  assert.equal(amount('0'),0);
  assert.equal(amount('–'),null);
  for (const raw of ['1,87 M','1.2','2:30','90/142','-33','0/h',Infinity,1e20])
    assert.throws(()=>amount(raw));
});
test('tabla inestable, filtro agregado, total incoherente y filas repetidas se rechazan',()=>{
  for (const change of [{selected:'Todas las materias primas'},{settled:false},{total:3000},
    {rows:[table.rows[0],table.rows[0]]},{observedAt:at(1)},{switched:true},
    {switched:true,previousRows:[...table.rows].reverse()},{requested:'wood',selected:'Madera'}])
    assert.throws(()=>materialPage({...table,...change}));
});
test('cambio de filtro con filas nuevas, sin asignar a las ciudades la carga en tránsito',()=>{
  const p=materialPage({...table,switched:true,previousRows:[{cityId:'A',stock:900}]});
  assert.equal(p.cities.length,2);
  assert.deepEqual(p.cities.map(c=>c.stocks.wine),[2000,1000]);
  assert.equal(p.cities[1].production_per_hour,undefined);
  assert.equal(p.cities[1].wine_consumption_per_hour,0);
  assert.equal(p.transit,undefined);
});
test('no se propagan HTML, direcciones ni campos libres de la pantalla',()=>{
  const p=materialPage({...table,html:'secreto',url:'secreto',rows:table.rows.map(x=>({...x,other:'secreto'}))});
  assert.ok(!JSON.stringify(p).includes('secreto'));
});
test('solo la ciudad activa y la ayuda del material correspondiente',()=>{
  assert.throws(()=>cityPage({...head,activeCityId:'B'}));
  const cell=head.cells[0];
  for (const change of [{cityId:'B'},{label:'Madera'},{capacity:'1,87 M'}])
    assert.throws(()=>cityPage({...head,cells:[{...cell,tooltip:{...cell.tooltip,...change}}]}));
  const c=cityPage({...head,recordedAt:at(5),cells:[{icon:'glass',stock:0,stockAt:at(1),
    tooltip:{label:'Cristal',cityId:'A',capacity:'2 000',observedAt:at(3)}}]}).cities[0];
  assert.deepEqual(c.field_times,{'stocks.crystal':at(1),'capacity.crystal':at(3)});
});
test('una captura repetida no mueve la hora de observación ni registra un envío',t=>{
  const db=fixture(t), page=materialPage(table);
  assert.equal(db.observations.capture(account,page).inserted,5);
  assert.equal(db.observations.capture(account,{...page,recordedAt:at(5)}).duplicates,5);
  assert.equal(db.observations.since(account,at(1),at(5)).length,0);
  assert.equal(db.observations.since(account,at(0),at(5)).length,5);
  assert.throws(()=>db.observations.capture({...account,accountId:'b'},page));
  assert.throws(()=>db.observations.capture(account,materialPage({...table,total:3100,rows:[{cityId:'A',stock:2600}]})));
});
test('un corte por lote respeta registro tardío, conflicto, otra cuenta y recuperación',t=>{
  const db=fixture(t);
  const obs=(id,seen,rec,stock)=>db.observations.capture(account,cityPage({...head,
    captureId:id,recordedAt:at(rec),cells:[{icon:'wine',stock,observedAt:at(seen)}]}));
  obs('a',0,0,20);obs('b',0,1,25);obs('c',1,2,23);
  const result=m=>db.observations.since(account,at(0),at(m))[0].status;
  assert.equal(result(0),'observed');
  assert.equal(result(1),'conflict');
  assert.equal(result(2),'observed');
  assert.equal(db.observations.since({...account,worldId:'otro'},at(0),at(2)).length,0);
  assert.throws(()=>db.observations.since(account,at(1),at(0)));
});
test('la visita se agrupa en el primer plazo útil sin adelantar una ventana futura',()=>{
  const needs=[{from:at(30),by:at(60)},{from:at(45),by:at(75)},{from:at(61),by:at(90)}];
  assert.equal(groupWindows(needs,at(0)).at,at(60));
  assert.deepEqual(groupWindows(needs,at(0)).group,needs.slice(0,2));
  assert.equal(groupWindows(needs,at(35),true).group.length,1);
  assert.equal(groupWindows(needs,at(80)).late,2);
  assert.throws(()=>groupWindows([{from:at(1),by:at(0)}],at(0)));
});
test('sin riesgo se espera al plazo de 24 h, sin abrir la cuenta',t=>{
  const db=fixture(t);
  db.observations.capture(account,cityPage(head));
  const p=round(db,{knownAt:at(60),lastFullAt:at(0),requests:[{series:{...account,cityId:'A',resource:'wine'}}]}).plan();
  assert.equal(p.status,'wait');
  assert.equal(p.at,at(1440));
  assert.equal(p.opens,0);
  assert.equal(p.requiresSession,false);
});
test('la intervención oportuna elimina una visita antes de su vencimiento',t=>{
  const db=fixture(t);
  const r=round(db,{lastFullAt:at(0),windows:[{...wine,from:at(30),by:at(60)}]});
  assert.equal(r.plan().at,at(60));
  const p=r.plan({now:at(35),open:'port:A'});
  assert.equal(p.opens,0);
  assert.equal(p.views[0].id,'port:A');
  db.observations.capture(account,cityPage({...head,recordedAt:at(35),cells:[{icon:'wine',stock:2040,observedAt:at(35)}]}));
  r.attempted('port:A');
  const q=r.plan({now:at(60)});
  assert.equal(q.status,'wait');
  assert.equal(q.at,at(1440));
  assert.equal(q.completedAt,null);
});
test('H1.5.4 adelanta la observación por reserva y plazo de transporte',t=>{
  const db=fixture(t);
  db.observations.capture(account,cityPage(head));
  const series={...account,cityId:'A',resource:'wine'};
  const requests=[{series,scenario:{productionPerHour:0,consumptionPerHour:100,
    capacity:10000},options:{reserve:1900,leadMinutes:120}}];
  const fresh=round(db,{lastFullAt:at(0),requests}).plan();
  assert.equal(fresh.status,'review');
  assert.equal(fresh.opens,0);
  const p=round(db,{knownAt:at(1),lastFullAt:at(0),requests}).plan();
  assert.equal(p.review.items[0].reason,'reserve');
  assert.deepEqual(ids(p),['city:A']);
  assert.equal(p.remainingDaily,54);
  assert.equal(p.completedAt,null);
});
test('una tabla parcial deja pendientes las filas que faltan y busca alternativa',t=>{
  const db=fixture(t);
  const r=round(db,{daily:[wine,stock('B'),stock('C')]});
  assert.deepEqual(ids(r.plan()),['material:wine']);
  db.observations.capture(account,materialPage(table));
  r.attempted('material:wine');
  const q=r.plan();
  assert.equal(q.remainingDaily,1);
  assert.deepEqual(ids(q),['city:C']);
  assert.equal(q.completedAt,null);
});
test('fallo, presupuesto y bloqueo sin reintentos ilimitados',t=>{
  const db=fixture(t);
  const r=round(db,{budget:1});
  assert.equal(r.plan().views[0].id,'material:wine');
  assert.throws(()=>r.attempted('city:A'));
  r.attempted('material:wine');
  const q=r.plan();
  assert.equal(q.status,'blocked');
  assert.equal(q.deferred.length,54);
  assert.equal(q.opens,0);
});
test('un conflicto en una sola ciudad mantiene abierto el control de inventario',t=>{
  const db=fixture(t),r=round(db,{daily:[wine]});
  db.observations.capture(account,materialPage(table));
  db.observations.capture(account,cityPage({...head,cells:[{icon:'wine',stock:10,observedAt:at(0)}]}));
  assert.equal(r.plan().conflicts.length,1);
  assert.equal(r.plan().completedAt,null);
});
test('los cinco filtros completan el inventario con la hora más antigua y salida breve',t=>{
  const db=fixture(t), r=round(db);
  for (let m=0;m<5;m++) {
    const p=r.plan({now:at(m)});
    const {id,resource}=p.views[0];
    const page=materialPage({...core,requested:resource,selected:labels[resource],switched:false,
      observedAt:at(m),recordedAt:at(m),rows:cityIds.map(cityId=>({cityId,stock:20+m,
        consumption:resource==='wine'?5:null}))});
    db.observations.capture(account,page);
    r.attempted(id);
  }
  const p=r.plan({now:at(6)});
  assert.equal(p.completedAt,at(0));
  assert.equal(p.remainingDaily,0);
  assert.equal(p.status,'review');
  assert.ok(!JSON.stringify(brief(p)).includes('targets'));
  assert.throws(()=>r.plan({now:at(4)}));
});
test('una columna auxiliar confirmada no acredita valores ni efectos',t=>{
  const db=fixture(t), r=round(db,{lastFullAt:at(0),windows:[{field:'movement.phase',from:at(0),by:at(0)}]});
  const signal={...account,view:'merchant',verified:true,field:'movement.phase',observedAt:at(0)};
  assert.deepEqual(ids(r.plan()),['merchant']);
  assert.throws(()=>r.confirm({...signal,verified:false}));
  assert.throws(()=>r.confirm({...signal,field:'movement.receipt'}));
  assert.throws(()=>r.confirm({...signal,accountId:'otra'}));
  r.confirm(signal);
  r.attempted('merchant');
  assert.equal(r.plan().status,'wait');
  assert.equal(db.observations.since(account,at(0),at(1)).length,0);
});
test('el texto del informe se proyecta por columnas y el total queda fuera de las ciudades',()=>{
  const headers=['Materia prima','en el depósito','Nivel','Trabajadores','Producción','Límite','Consumo','Tiempo'];
  const body=[{cityId:'B',cells:['Sur','1 000',2,'3/4','-','3h','0/h','-']},
    {cityId:'A',cells:['Norte','2 000',2,'3/4','100/h','2h','60/h','-']},
    {cells:['Transportes de bienes','500']},{cells:['Total','3 500']}];
  const label=empireRows({headers,body},'wine');
  const data=materialPage({...table,...label});
  assert.deepEqual(data.cities.map(c=>[c.id,c.stocks.wine]),[['B',1000],['A',2000]]);
  assert.throws(()=>empireRows({headers,body},'wood'));
  assert.throws(()=>empireRows({headers,body:[...body,{cells:['Sur',222]}]},'wine'));
  assert.throws(()=>empireRows({headers:[...headers,'Consumo'],body},'wine'));
  assert.throws(()=>empireRows({headers,body:[{cityId:'A',cells:['Norte',200]}]},'wine'));
});
test('en una revisión integral se conserva la alerta específica y el límite de aperturas',t=>{
  const db=fixture(t);
  const series={...account,cityId:'A',resource:'sulfur'};
  const r=round(db,{requests:[{series}],budget:1});
  assert.deepEqual(ids(r.plan()),['material:sulfur']);
  r.attempted('material:sulfur');
  assert.equal(r.plan({now:at(1)}).opens,0);
  assert.throws(()=>round(db,{requests:[{series:{...series,worldId:'otro'}}]}));
  assert.throws(()=>round(db,{lastFullAt:at(1)}));
});
test('la página abierta puede adelantar una lectura aunque no cambie el número de filtros',()=>{
  const plan=choose(daily,{open:'port:A'});
  assert.equal(plan.opens,5);
  assert.equal(plan.views[0].id,'port:A');
  assert.equal(plan.views[0].targets.length,6);
  assert.equal(plan.views.flatMap(v=>v.targets).length,54);
});
test('si falta capacidad, el saldo antiguo y el informe imperial no bastan',t=>{
  const db=fixture(t);
  db.observations.capture(account,materialPage(table));
  const series={...account,cityId:'A',resource:'wine'};
  const p=round(db,{knownAt:at(1),lastFullAt:at(0),requests:[{series}]}).plan();
  assert.equal(p.review.items[0].reason,'missing_capacity');
  assert.deepEqual(ids(p),['city:A']);
  assert.deepEqual(p.views[0].hover,['wine']);
  assert.equal(p.views[0].targets.length,2);
});
test('si falta la tasa se conserva la necesidad aunque haya un guion en la producción',t=>{
  const db=fixture(t);
  db.observations.capture(account,materialPage(table));
  const r=round(db,{daily:[req('resource.production','B','wine'),stock('B')]});
  assert.equal(r.plan().remainingDaily,1);
  assert.equal(r.plan().views[0].targets[0].field,'resource.production');
});
test('perfil diario con dos tasas por ciudad y sin suponer ceros en los otros materiales',()=>{
  const rates=Object.fromEntries(cityIds.map(id=>[id,['wood','marble']]));
  const profile=inventory(cityIds,rates);
  assert.equal(profile.length,72);
  assert.equal(choose(profile).opens,5);
  assert.throws(()=>inventory(cityIds,{A:['clay']}));
  assert.throws(()=>inventory(cityIds,{Z:['wood']}));
});
test('un reloj nuevo no acredita la frescura de una celda retenida o sin fecha',t=>{
  const db=fixture(t);
  const rows=table.rows.map(r=>({...r,stockAt:at(0),productionAt:null}));
  const p=materialPage({...table,rows,observedAt:at(5),recordedAt:at(5)});
  db.observations.capture(account,p);
  const r=round(db,{knownAt:at(4),daily:[wine,req('wine.consumption','A'),req('resource.production','A','wine')]});
  const a=r.plan({now:at(5)});
  assert.equal(a.remainingDaily,2);
  assert.equal(a.reused,1);
});
