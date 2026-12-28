import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openLedger} from '../src/store.mjs';
import {adjustments} from '../src/shipment-events.mjs';
import {resources} from '../src/catalog.mjs';
import {arrivalRow,cargoOf,departureEvidence,matchArrivals,parseFleet} from '../src/fleet.mjs';
import {contrastOrigins,evaluate,evaluationReceipt,freezeEconomy,observations,project,
  score,scoreDestination,selectMaterials,withReads} from '../src/evaluation.mjs';

const scope={host:'ejemplo.invalid',player:'Ejemplo'};
const account={worldId:'mundo',accountId:'cuenta'};
const profile={binding:scope,account,cityIds:['13','47'],cityNames:{13:'Sur',47:'Isla Norte'},
  productionByCity:{13:['wood','wine'],47:['wood','marble']}};
const utc=t=>'2025-01-03T'+t+'Z', clock=t=>'03.01.2025 '+t+' CET';
const row={rowKey:'eta123',ships:'2',mission:'Transporte (en marcha)',origin:'Sur',
  target:'Isla Norte (Ejemplo )',eta:'2m 40s',capacity:'450/900',labels:['400 Vino','50 Madera','400 Vino']};
const report={ships:'1 (3)',clock:clock('11:00:00'),rows:[row]};
const read=(rows=[row],ships=report.ships)=>parseFleet(profile,{scope,report:{...report,rows,ships}});
const fleet=read();
const registered=utc('10:05:00');
const text='Mercancías Sur 03.01.2025 11:02 Tu flota mercante de Sur ha llegado a Isla Norte y ha traído los siguientes bienes: 50 Madera 400 Vino';
const arrival=arrivalRow('m7',text,'CET');
const match=(arrivals,source=fleet)=>matchArrivals(profile,source,
  {scope,clock:clock('11:04:00'),arrivals},registered);

test('Una cifra repetida por icono solo cuenta una vez en esa fila',()=>{
  assert.deepEqual(cargoOf(['1.200 Vino','1 200 Vino','8 Mármol']),{wine:1200,marble:8});
  assert.equal(fleet.movements[0].units,450);
  assert.equal(fleet.movements[0].due,utc('10:02:40'));
  assert.equal(fleet.unclassified,0);
  assert.equal(read([row],'1 (4)').unclassified,1);
  assert.throws(()=>cargoOf(['25 Vino','20 Vino']));
  for(const s of ['0 Vino','1.2 Vino','22 Oro','12k Vino']) assert.throws(()=>cargoOf([s]));
});

test('Ámbito, destino, fase, capacidad y barcos se verifican antes de guardar',()=>{
  for(const bad of [{target:'Isla Norte (Otro )'},{origin:'Puerto'},{mission:'Regreso'},
    {eta:'3m 64s'},{capacity:'450/449'},{capacity:'400/900'},{ships:'6'},{rowKey:'?'}])
    assert.throws(()=>read([{...row,...bad}]));
  assert.throws(()=>read([]));
  assert.throws(()=>read([row,row],'1 (5)'));
  assert.throws(()=>parseFleet(profile,{scope:{...scope,host:'otro'},report}));
  assert.throws(()=>parseFleet({...profile,cityNames:{13:'Sur',47:'Sur'}},{scope,report}));
});

test('La fila del Intendente acredita la ruta y la carga independientemente del orden',()=>{
  assert.equal(arrival.minuteUTC,utc('10:02:00'));
  const r=match([arrival]);
  assert.equal(r.evidence.length,1);
  assert.equal(r.evidence[0].movementId,fleet.movements[0].movementId);
  assert.equal(r.evidence[0].at,undefined);
  assert.throws(()=>arrivalRow('b','Entrega pendiente','CET'));
  assert.throws(()=>arrivalRow('b',text+' 8 Oro','CET'));
  assert.throws(()=>match([arrival,arrival]));
  assert.throws(()=>match([{...arrival,minuteUTC:utc('10:06:00')}]));
});

test('El vencimiento, por sí solo, no acredita la llegada',()=>{
  assert.equal(match([]).unmatched,1);
  for(const change of [{origin:'Isla Norte',destination:'Sur'},{labels:['450 Vino']},
    {minuteUTC:utc('09:55:00')}]) assert.equal(match([{...arrival,...change}]).unused,1);
});

test('Dos viajes iguales o dos avisos compatibles exigen más pruebas',()=>{
  const two=read([row,{...row,rowKey:'eta124'}],'0 (4)');
  assert.equal(two.totals.wine,800);
  assert.equal(match([arrival],two).unmatched,2);
  assert.equal(match([arrival,{...arrival,key:'m8'}]).evidence.length,0);
});

test('Reimportar conserva un viaje, dos líneas recibidas y ningún débito inventado',t=>{
  const l=openLedger(':memory:');
  t.after(()=>l.close());
  for(const cityId of profile.cityIds) l.saveCity({...account,cityId,name:profile.cityNames[cityId]});
  const insert=rows=>l.shipments.ingest(account,rows), review=()=>l.shipments.review(account,registered);
  insert([{kind:'session',source:'player',activity:'shipments',evidenceId:'s',
    observedAt:utc('09:59:59'),recordedAt:registered}]);
  const start=departureEvidence(fleet,registered);
  assert.equal(insert(start).inserted,1);
  assert.equal(insert(start).duplicates,1);
  assert.equal(review().effects.length,0);
  assert.equal(review().movements[0].status,'sent');
  const end=match([arrival]).evidence;
  assert.equal(insert(end).inserted,1);
  assert.equal(insert(end).duplicates,1);
  assert.equal(review().pendingSessions.length,1);
  insert([{kind:'session_review',source:'review',sessionId:'s',evidenceId:'v',
    observedAt:registered,recordedAt:registered,basis:'Conciliación de avisos y carga.'}]);
  const r=review();
  assert.equal(r.pendingSessions.length,0);
  assert.equal(r.movements.length,1);
  assert.equal(r.movements[0].status,'delivered');
  assert.equal(r.movements[0].attribution,'unattributed');
  assert.equal(r.effects.length,2);
  const a=adjustments(r,{cityId:'47',resource:'wine',observedAt:registered});
  assert.deepEqual(a.changes,[]);
  assert.deepEqual(a.issues,[]);
  assert.equal(a.covered.length,1);
});

const sample=(at,label,rows,transit='0')=>({proof:at===1?'opened':'filter',report:{
  clock:clock('11:00:0'+at),label,rows,transit,exact:null,
  total:String(rows.reduce((sum,r)=>sum+Number(r[1]),+transit))}});
const samples=[
  sample(1,'Vino',[['13','410','10/h','8/h'],['47','0','-','3/h']],'400'),
  sample(2,'Madera',[['47','12','2/h'],['13','52','6/h']],'50'),
  sample(3,'Mármol',[['13','17','-'],['47','12','7/h']]),
  sample(4,'Cristal',[['13','1','-'],['47','2','-']]),
  sample(5,'Azufre',[['13','3','-'],['47','0','-']])
];
const limited=samples.slice(0,2);
const truth=observations(profile,samples);
const transit=Object.fromEntries(resources.map(k=>[k,0]));
const openings=truth.map(({resource,cityId,units})=>({resource,cityId,
  units:units+(cityId==='13'?({wine:400,wood:50,sulfur:9}[resource]??0):0),
  at:utc('09:00:00'),recordedAt:utc('09:01:00'),production:0,consumption:0}));
const base={knownAt:utc('09:30:00'),openings,transit};

test('Selección con el tránsito anterior y la flota disponible antes de leer saldos',()=>{
  assert.deepEqual(selectMaterials(transit,fleet.totals),['wine','wood']);
  assert.deepEqual(selectMaterials({...transit,wine:399},{...fleet.totals,marble:30}),['wood','marble']);
  assert.throws(()=>selectMaterials({},fleet.totals));
  assert.throws(()=>freezeEconomy(profile,{complete:false}));
});

test('Las tres políticas comparten instantes, el control queda fuera del híbrido',()=>{
  const {A,B,C}=evaluate(profile,base,fleet,limited,samples);
  assert.deepEqual([A.views,B.views,C.views],[6,0,3]);
  assert.deepEqual([A.visibleTrips,B.visibleTrips,C.visibleTrips],[1,0,1]);
  assert.deepEqual([A.all.absolute,B.all.absolute,C.all.absolute],[0,459,9]);
  assert.deepEqual([A.measured,B.measured,C.measured],[10,0,4]);
  assert.deepEqual([A.unread,B.unread.count,C.unread.count],[null,10,6]);
  assert.equal(C.unread.inside,5);
  assert.equal(C.unread.wape,9/35);
  assert.deepEqual(contrastOrigins(B.rows,fleet).map(v=>v.residual),[0,0]);
  assert.equal(evaluationReceipt(B.measured,10).cargaVisible,null);
  assert.equal(evaluationReceipt(C.measured,10,fleet).cargaVisible,450);
  assert.throws(()=>contrastOrigins(A.rows,fleet));
});

test('Cambiar un control oculto cambia el error, conservando las predicciones',()=>{
  const next=samples.slice(0,-1).concat(sample(5,'Azufre',[['13','12','-'],['47','0','-']]));
  const first=evaluate(profile,base,fleet,limited,samples).C;
  const second=evaluate(profile,base,fleet,limited,next).C;
  assert.deepEqual(first.rows.map(o=>o.units),second.rows.map(o=>o.units));
  assert.equal(second.unread.absolute,0);
  assert.throws(()=>evaluate(profile,base,fleet,samples,samples));
  assert.throws(()=>evaluate(profile,base,fleet,limited,samples.slice(0,4)));
  assert.throws(()=>evaluate(profile,{...base,knownAt:registered},fleet,limited,samples));
});

test('Solo se cotejan pares únicos de un mismo instante',()=>{
  const clocks=Object.fromEntries(truth.map(v=>[v.resource,v.at]));
  const projected=project(profile,base,clocks);
  assert.throws(()=>withReads(projected,truth,['wine']));
  assert.throws(()=>withReads(projected,[],['wine']));
  assert.throws(()=>score(projected,truth.map(r=>({...r,at:registered}))));
  assert.throws(()=>score(projected,[...truth.slice(1),truth[1]]));
  assert.throws(()=>project(profile,{...base,openings:openings.slice(1)},clocks));
  assert.equal(score([projected[0]],[{...truth[0],units:0}]).all.wape,null);
});

test('La predicción de destino usa tasas y carga fijadas antes de consultar',()=>{
  const controls=[{cityId:'47',resource:'wine',at:utc('11:30:00'),units:469}];
  const forecast={wine:{from:utc('10:00:00'),flow:-20,start:100,incoming:400}};
  const r=scoreDestination('47',forecast,controls);
  assert.equal(r.rows[0].predicted,470);
  assert.equal(r.mae,1);
  assert.equal(r.wape,1/469);
  assert.throws(()=>scoreDestination('47',forecast,[...controls,...controls]));
  assert.throws(()=>scoreDestination('13',forecast,controls));
});

test('El corte rechaza una tasa futura incluso si se leyó antes de evaluar',()=>{
  const field={cityId:'13',resource:'wine',status:'observed',observedAt:utc('09:00:00'),
    firstRecordedAt:utc('09:01:00')};
  const snapshot={...account,complete:true,fields:[
    {...field,field:'resource.stock',value:100},{...field,field:'resource.production',value:12},
    {...field,field:'wine.consumption',value:2}
  ]};
  assert.equal(freezeEconomy(profile,snapshot)[0].production,12);
  snapshot.fields[1].observedAt=registered;
  assert.throws(()=>freezeEconomy(profile,snapshot));
});

test('El cambio de filtro requiere evidencia y se comprueba la suma con lo embarcado',()=>{
  assert.throws(()=>observations(profile,[{...samples[0],proof:'retained'}]));
  assert.throws(()=>observations(profile,[samples[0],{...samples[1],proof:'opened'}]));
  assert.throws(()=>observations(profile,[{...samples[0],report:{...samples[0].report,transit:'0'}}]));
});

test('El control posterior exige saldo no agotado antes de suponer todas las entradas',()=>{
  assert.throws(()=>scoreDestination('13',{wine:{from:utc('09:00:00'),flow:-10,start:0,incoming:100}},
    [{cityId:'13',resource:'wine',at:utc('10:00:00'),units:90}]));
});

test('El lector de salidas rechaza una carga en puerto y entiende avisos con hora corta',()=>{
  assert.throws(()=>read([{...row,mission:'Transporte (En proceso de carga)',eta:'1m 12s (En proceso de carga)'}]));
  const short=text.replace('11:02','0:02');
  assert.equal(arrivalRow('x',short,'CET').minuteUTC,'2025-01-02T23:02:00Z');
  assert.throws(()=>arrivalRow('x',short.replace('0:02','0:60'),'CET'));
});
