import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {openLedger} from '../src/store.mjs';
import {empireReader,planGaps} from '../src/empire.mjs';
import {resources} from '../src/catalog.mjs';
import {chooseViews} from '../src/views.mjs';

const account = {worldId:'w',accountId:'a'};
const time = m => new Date(Date.parse('2026-03-01T10:00:00Z')+m*60000).toISOString().replace('.000Z','Z');
const opts = {account,cityIds:['A','B'],knownAt:time(20),validFrom:time(0)};
const city = (cityId,a=account) => ({...a,cityId,name:'Ciudad '+cityId});
const stocks = Object.fromEntries(resources.map((r,i)=>[r,100+i]));
function fixture(t) {
  const ledger=openLedger(':memory:');
  t.after(()=>ledger.close());
  for(const id of opts.cityIds) ledger.saveCity(city(id));
  return ledger;
}
function capture(ledger,id,m,values,{at=m,a=account}={}) {
  const cities = Object.entries(values).map(([id,stocks])=>({id,stocks,
    field_times:Object.fromEntries(Object.keys(stocks).map(r=>['stocks.'+r,time(m)]))}));
  return ledger.observations.capture(a,{...a,captureId:id,source:'ficticia',recordedAt:time(at),cities});
}
const find = (snapshot,id,r) => snapshot.fields.find(f => f.field==='resource.stock' && f.cityId===id && f.resource===r);

test('un perfil ampliado se lee en una sentencia preparada que se ejecuta una sola vez',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(readFileSync(new URL('../src/schema.sql',import.meta.url),'utf8'));
  let prepares=0,calls=0;
  const reader=empireReader({prepare(sql){
    prepares++;
    const run=db.prepare(sql);
    return {all(...args){calls++;return run.all(...args);}};
  }});
  const cityIds=[...'ABCDEFGHI'];
  const productionByCity=Object.fromEntries(cityIds.map(id=>[id,['wood','wine']]));
  const snapshot=reader.read({...opts,cityIds,productionByCity});
  assert.equal(prepares,1);
  assert.equal(calls,1);
  assert.equal(snapshot.counts.missing,72);
  assert.equal(snapshot.complete,false);
  assert.equal(planGaps(snapshot,{premium:true}).opens,5);
});

test('dos ciudades, varios materiales y el vino histórico conservan fecha y cero',t=>{
  const ledger=fixture(t);
  capture(ledger,'uno',1,{A:stocks,B:stocks});
  ledger.record(city('B'),{units:0,source:'control',eventId:'uno',observedAt:time(5),recordedAt:time(8)});
  const snap=ledger.empire.read(opts);
  assert.deepEqual(snap.counts,{observed:10,stale:0,missing:2,conflict:0});
  assert.equal(find(snap,'B','wine').value,0);
  assert.equal(find(snap,'B','wine').firstRecordedAt,time(8));
  assert.equal(find(snap,'A','wood').value,100);
  assert.equal(snap.oldest,time(1));
  assert.equal(snap.newest,time(5));
  assert.deepEqual(planGaps(snap,{premium:true}).views.map(x=>x.id),['material:wine']);
});

test('no se adelantan registros tardíos o de otro ámbito',t=>{
  const ledger=fixture(t);
  capture(ledger,'uno',1,{A:stocks});
  capture(ledger,'dos',3,{A:{wine:88,wood:18}},{at:21});
  capture(ledger,'tres',2,{A:{wine:66,wood:19}},{at:22});
  for(const a of [{...account,worldId:'w2'},{...account,accountId:'b'}]) {
    ledger.saveCity(city('A',a));
    capture(ledger,'otra',19,{A:{wine:99,wood:99}},{a});
  }
  for(const [m,wine,wood] of [[20,101,100],[21,88,18],[22,88,18]]) {
    const snap=ledger.empire.read({...opts,knownAt:time(m)});
    assert.equal(find(snap,'A','wine').value,wine);
    assert.equal(find(snap,'A','wood').value,wood);
  }
});

test('los desacuerdos simultáneos bloquean ambos registros hasta una observación posterior',t=>{
  const ledger=fixture(t);
  capture(ledger,'uno',1,{A:stocks});
  capture(ledger,'dos',1,{A:{wood:100,wine:101}});
  assert.equal(ledger.empire.read(opts).counts.conflict,0);
  capture(ledger,'tres',1,{A:{wood:999,wine:999}});
  const snap=ledger.empire.read(opts);
  assert.equal(snap.counts.conflict,2);
  assert.equal(find(snap,'A','wine').value,null);
  assert.equal(find(snap,'A','wood').value,null);
  capture(ledger,'cuatro',3,{A:stocks});
  assert.equal(ledger.empire.read(opts).counts.conflict,0);
});

test('una relectura parcial no rejuvenece los demás campos',t=>{
  const ledger=fixture(t);
  capture(ledger,'viejo',0,{A:stocks,B:stocks});
  capture(ledger,'actual',16,{A:{wine:90},B:{wine:0}});
  const snap=ledger.empire.read({...opts,validFrom:time(16)});
  assert.deepEqual(snap.counts,{observed:2,stale:8,missing:2,conflict:0});
  assert.equal(find(snap,'A','marble').value,null);
  assert.equal(find(snap,'A','marble').observedAt,time(0));
  assert.equal(snap.complete,false);
  assert.equal(planGaps(snap,{budget:0}).deferred.length,10);
});

test('el consumo y los campos opcionales de producción y capacidad mantienen su precisión',t=>{
  const ledger=fixture(t);
  capture(ledger,'stock',5,{A:stocks});
  ledger.observations.capture(account,{...account,captureId:'insumos',source:'control',recordedAt:time(5),
    cities:[{id:'A',production_per_hour:{wood:44.75},wine_consumption_per_hour:3,capacity:stocks,
      field_times:{'production_per_hour.wood':time(4),wine_consumption_per_hour:time(3),capacity:time(2)}}]});
  const snap=ledger.empire.read({...opts,cityIds:['A'],productionByCity:{A:['wood']},includeCapacity:true});
  assert.equal(snap.complete,true);
  assert.equal(snap.counts.observed,12);
  assert.equal(snap.fields.find(f=>f.field==='resource.production').value,44.75);
  assert.equal(planGaps(snap).opens,0);
});

test('la consulta valida fechas, producción, ámbito y ciudades sin interpolar identificadores',t=>{
  const ledger=fixture(t);
  for(const bad of [{validFrom:time(21)},{cityIds:[]},{cityIds:['A','A']},{account:{}},{productionByCity:{C:['wood']}}])
    assert.throws(()=>ledger.empire.read({...opts,...bad}));
  const id="ciudad 'entre comillas'";
  ledger.saveCity(city(id));
  capture(ledger,'a',5,{[id]:stocks});
  assert.equal(ledger.empire.read({...opts,cityIds:[id]}).counts.observed,5);
});

test('el Palacio responde a gobierno y tipo de isla, nunca a existencias',()=>{
  const plan=chooseViews({cityIds:['A'],goals:[{field:'account.government'},{field:'island.luxury'}]});
  assert.deepEqual(plan.views.map(v=>v.id),['palace']);
  const stock=chooseViews({cityIds:['A'],open:'palace',goals:[{cityId:'A',field:'resource.stock',resource:'wood'}]});
  assert.equal(stock.opens,1);
});
