import test from 'node:test';
import assert from 'node:assert/strict';
import {openLedger} from '../src/store.mjs';
import {parseShrine,worshipAt,graceWindow} from '../src/shrine.mjs';
import {pendingResources,shrineLimit} from '../src/shrine-log.mjs';
import {contrastProduction} from '../src/production.mjs';

const start='2026-03-28T08:00:00Z',end='2026-03-31T08:00:00Z';
const after='2026-03-28T08:05:00Z',next='2026-04-01T08:00:00Z';
const exact={observedAt:start,worship:1000,donation:{from:start,through:start}};
const scope={host:'test.example',player:'Ejemplo'},account={worldId:'test',accountId:'user'};
const profile={account,binding:scope,cityIds:['1','2'],ageLimitSeconds:86400,
  productionByCity:{1:['wine'],2:['marble']}};
const sample={clock:'28.03.2026 9:00:00 CET',level:12,cityId:'1',text:[
  'Favor: 1 800','Vista general\tVenerar','Pan','Benevolencia: -','0 / 1000',
  'Dioniso','Benevolencia: 2D 23h','1000 / 1000','Tique','Benevolencia: 3h 25m','400 / 1000',
  'Pluto','Benevolencia: -','Tea','Benevolencia: -','0 / 1000','Hefesto','Benevolencia: -','0 / 1000'
].join('\n')};
const panel=()=>parseShrine(sample);
function fixture(t) {
  const ledger=openLedger(':memory:');
  t.after(()=>ledger.close());
  for(const cityId of profile.cityIds)ledger.saveCity({...account,cityId,name:'Ciudad '+cityId});
  return ledger;
}

test('la barra, la reserva común y el contador son variables distintas',()=>{
  const {readings,favor,observedAt}=panel();
  assert.equal(observedAt,start);
  assert.equal(favor,1800);
  assert.equal(readings.marble.worship,400);
  assert.equal(readings.wine.timer,'2D 23h');
  assert.equal(worshipAt({...readings.wood,observedAt},after).status,'inactive');
  assert.equal(worshipAt({...readings.wine,observedAt},after).status,'protected');
});
test('un panel incompleto, duplicado o ilegible se descarta entero',()=>{
  for(const text of [sample.text.replace('Tea','Dioniso'),sample.text.replace('400 / 1000',''),
    sample.text.replace('2D 23h','2D 25h'),sample.text.replace('400 /','1100 /'),
    sample.text.replace('1 800','1M'),sample.text.replace('2D 23h','pronto')])
    assert.throws(()=>parseShrine({...sample,text}));
  assert.throws(()=>parseShrine({...sample,donations:{otro:exact.donation}}));
});
test('72 horas transcurridas aun cuando cambie la hora de Madrid',()=>{
  assert.deepEqual(graceWindow(exact),{earliest:end,latest:end});
  assert.equal(worshipAt(exact,'2026-03-31T07:59:59Z').status,'protected');
  assert.equal(worshipAt(exact,end).status,'review');
  assert.equal(worshipAt(exact,start).status,'observed');
});
test('la primera caída es provisional y el mínimo de las dos curvas es cero',()=>{
  const h=worshipAt(exact,end).hypothesis;
  assert.deepEqual(h.atExpiry,{min:900,max:900});
  assert.deepEqual(h.afterDay,{min:1000,max:1000});
  assert.deepEqual(worshipAt(exact,next).hypothesis.atExpiry,{min:800,max:800});
  assert.deepEqual(worshipAt(exact,'2026-04-25T09:00:00Z').hypothesis.afterDay,{min:0,max:0});
  assert.equal(worshipAt(exact,next).worship,1000);
});
test('el contador abreviado deja una ventana y la donación puede acotarla',()=>{
  const r={observedAt:start,worship:1000,timer:'2D 23h'};
  assert.deepEqual(graceWindow(r),{earliest:'2026-03-31T06:00:00Z',latest:end});
  assert.deepEqual(worshipAt(r,'2026-03-31T07:00:00Z').hypothesis.atExpiry,{min:900,max:1000});
  const from='2026-03-28T07:45:00Z';
  assert.equal(graceWindow({...r,donation:{from,through:start}}).earliest,'2026-03-31T07:45:00Z');
  assert.throws(()=>graceWindow({...r,donation:{from:start,through:after}}));
  assert.throws(()=>graceWindow({...exact,timer:'5h'}));
  assert.throws(()=>worshipAt(exact,'2026-03-28T07:59:59Z'));
});
test('sin contador no se inventa una nueva gracia',()=>{
  assert.equal(worshipAt({observedAt:start,worship:600,timer:'-'},after).reason,'unknown_timer');
  assert.throws(()=>graceWindow({...exact,worship:0}));
});
test('registro tardío, aislado, idempotente y reversible por lote',t=>{
  const {shrine}=fixture(t),item=panel();
  const write=(rows,s=scope)=>shrine.capture(profile,s,rows,after);
  assert.equal(shrine.outlook(account,start),null);
  assert.throws(()=>write([item],{...scope,player:'otro'}));
  assert.throws(()=>write([{...item,cityId:'4'}]));
  assert.throws(()=>write([{...item,observedAt:next}]));
  assert.equal(write([item]).inserted,1);
  assert.equal(write([item]).duplicates,1);
  assert.equal(shrine.outlook(account,start),null);
  assert.equal(shrine.outlook({...account,accountId:'else'},after),null);
  assert.throws(()=>write([{...item,observedAt:after},{...item,favor:12}]));
  const view=shrine.outlook(account,after);
  assert.equal(view.observedAt,start);
  assert.equal(view.checkBy,'2026-03-28T11:24:00Z');
  assert.equal(view.resources.wine.changedBy,null);
  assert.equal(shrine.outlook(account,after,next).resources.wine.status,'review');
});
test('una nueva donación renueva solo el reloj de la deidad elegida',t=>{
  const {shrine}=fixture(t);
  const a=panel(),b=panel();
  b.observedAt=after;
  b.readings.wine.donation={from:after,through:after};
  b.readings.marble.timer='3h 20m';
  shrine.capture(profile,scope,[a,b],after);
  const state=shrine.outlook(account,after);
  assert.equal(state.resources.wine.grace.earliest,'2026-03-31T08:05:00Z');
  assert.equal(state.resources.marble.changedBy,null);
  assert.equal(state.resources.marble.grace.earliest,'2026-03-28T11:24:00Z');
  assert.equal(shrineLimit(state,'wine',start).reason,'refresh_after_donation');
  assert.equal(shrineLimit(state,'wine',after).reason,undefined);
});
test('una variación de barra invalida la producción anterior aun tras otra visita',t=>{
  const {shrine}=fixture(t);
  const a=panel(),b=panel(),c=panel();
  a.readings.wine={worship:600,timer:'-'};
  b.observedAt='2026-03-28T08:01:00Z';
  c.observedAt=after;
  shrine.capture(profile,scope,[a,b,c],after);
  const r=shrine.outlook(account,after);
  assert.equal(r.resources.wine.changedBy,b.observedAt);
  assert.equal(r.resources.wood.changedBy,null);
});

function addEconomy(l,at) {
  l.observations.capture(account,{...account,source:'test',captureId:at,recordedAt:at,
    cities:['1','2'].map(id=>({id,stocks:{wine:300},production_per_hour:{wine:10},wine_consumption_per_hour:30,
      capacity:{wine:1000},field_times:{'stocks.wine':at,'production_per_hour.wine':at,
        'capacity.wine':at,wine_consumption_per_hour:at}}))});
}
function route(l) {
  l.incidents.capture(profile,scope,[{kind:'routes',item:{observedAt:start,routes:[
    {originId:'1',destinationId:'2',slot:'0',units:120,hour:11,resource:'wine',validThrough:end}]}}],start);
}
test('la gracia limita ruta y taberna de origen sin afectar al destino consumidor',t=>{
  const l=fixture(t),row=panel();
  addEconomy(l,start);route(l);
  const baseline=l.incidents.taverns(profile,after)[1];
  row.readings.wine.timer='1h 2m';
  l.shrine.capture(profile,scope,[row],after);
  assert.equal(l.incidents.forecast(profile,after).routes[0].reason,'rate_expires');
  const [producer,consumer]=l.incidents.taverns(profile,after);
  assert.equal(producer.validUntil,'2026-03-28T09:01:00Z');
  assert.deepEqual(consumer,baseline);
  assert.equal(consumer.status,'risk');
  assert.notEqual(consumer.validUntil,producer.validUntil);
});
test('un nuevo informe desbloquea la tasa y el motor no multiplica un total bonificado',t=>{
  const l=fixture(t),row=panel();
  addEconomy(l,start);route(l);
  row.observedAt=after;
  row.readings.wine.donation={from:after,through:after};
  l.shrine.capture(profile,scope,[row],after);
  const report=()=>l.incidents.forecast(profile,after).routes[0];
  const pending=()=>pendingResources(profile,l.observations,l.shrine.outlook(account,after),after);
  assert.deepEqual(pending(),['wine']);
  assert.equal(report().reason,'refresh_after_donation');
  assert.equal(l.incidents.taverns(profile,after)[0].reason,'refresh_after_donation');
  assert.throws(()=>l.watch.prepare(profile,after),/Renovar santuario/);
  addEconomy(l,after);
  assert.deepEqual(pending(),[]);
  assert.equal(report().dailyNet,-480);
});

test('el cálculo de incertidumbre respeta la primera caducidad y permite un consumo sin explotación',t=>{
  const l=fixture(t),row=panel();
  addEconomy(l,start);
  row.readings.wine.timer='10m';
  l.shrine.capture(profile,scope,[row],after);
  const ask=(cityId,when,extra={})=>l.uncertainty.assess({...account,cityId,resource:'wine'},
    {knownAt:after,targetAt:when,...extra});
  assert.equal(ask('1','2026-03-28T08:08:59Z').status,'estimated');
  assert.equal(ask('1','2026-03-28T08:09:00Z').reason,'outside_horizon');
  assert.equal(ask('2','2026-03-28T08:10:00Z',{productionPerHour:0}).status,'estimated');
});

const original={resource:'wine',cityId:'1',observedAt:start,productionPerHour:180,
  parts:{workers:100,helpers:0,technocracy:20,world:20,reward:20,
    theater:0,helios:0,building:20,deity:10,corruption:0}};
const later={resource:'wine',cityId:'1',observedAt:after,productionPerHour:192,parts:{deity:20}};
test('el contraste separa el cambio observado de la hipótesis y no usa el resultado para predecir',()=>{
  const result=contrastProduction(original,later);
  assert.equal(result.observedChange,12);
  assert.equal(result.roundedError,0);
  assert.equal(contrastProduction(original,{...later,productionPerHour:190}).roundedError,2);
  assert.equal(contrastProduction({...original,parts:{...original.parts,world:null}},later).status,'incomplete');
  assert.deepEqual(contrastProduction(original,{...later,parts:{}},{deity:20}).assumptions,{deity:20});
  assert.equal(contrastProduction({...original,expires:{theater:after}},later).status,'refresh');
});
test('el contraste rechaza identidades, fechas y porcentajes contradictorios',()=>{
  for(const delta of [{cityId:'2'},{resource:'wood'},{observedAt:start},{productionPerHour:-1}])
    assert.throws(()=>contrastProduction(original,{...later,...delta}));
  assert.throws(()=>contrastProduction(original,later,{deity:40}));
});
