import test from 'node:test';
import assert from 'node:assert/strict';
import {operationBook} from '../src/operations.mjs';
import {shipmentIntents} from '../src/operation-intent.mjs';
import {tradeBalance} from '../src/trade-balance.mjs';
import {multiTripPlan} from '../src/multi-trip.mjs';
import {resources} from '../src/catalog.mjs';

const account={worldId:'demo',accountId:'user'};
const at=m=>'2026-02-02T08:'+String(m).padStart(2,'0')+':00Z';
const route={originId:'A',destinationId:'B'};
const line=(needId,offset=0,units=320,total=320)=>({needId,resource:'wood',offset,units,total});
const propose=(id='a',lines=[line('job-'+id)],m=0)=>({kind:'propose',operationId:id,
  eventId:'plan-'+id,proposalId:'p-'+id,recordedAt:at(m),expiresAt:at(m+5),
  turnId:'group',stateVersion:'state-1',rulesVersion:'rules-1',intent:{...route,ships:1,lines}});
const reserve=(id='a')=>({kind:'reserve',operationId:id,eventId:'reserve-'+id,
  recordedAt:at(1),proposalId:'p-'+id,reservationId:'r-'+id});
const attempt=(id='a')=>({kind:'attempt',operationId:id,eventId:'attempt-'+id,
  recordedAt:at(2),reservationId:'r-'+id,attemptId:'i-'+id});
const cancel={kind:'cancel',operationId:'a',eventId:'cancel',recordedAt:at(3),reason:'Cambio de objetivo'};
function setup(...ids) {
  const b=operationBook(account);
  for(const id of ids)b.record(propose(id));
  for(const id of ids)b.record(reserve(id));
  for(const id of ids)b.record(attempt(id));
  return b;
}
const row=(b,m=30)=>b.review(at(m)).operations[0];
const fact=(name,m,fields)=>({kind:'evidence',eventId:name,recordedAt:at(m),
  fact:{observedAt:at(m),evidenceId:name,...fields}});
const link=(id='a',movementId='move')=>fact('l-'+id,6,{kind:'link',source:'review',caseId:'i-'+id,
  movementId,basis:'Cotejo sintético'});
const transport=(kind,m,source='movements',extra={})=>fact(kind+m,m,
  {kind,source,movementId:'move',...route,cargo:{wood:320},...extra});
const copy=b=>operationBook(account,JSON.parse(JSON.stringify(b.snapshot())));

test('interrupción justo tras el intento, dos reinicios y una nueva propuesta en otro turno',()=>{
  const b=setup('a');
  const next=copy(copy(b));
  assert.deepEqual(next.snapshot(),b.snapshot());
  assert.deepEqual(next.review(at(30)),b.review(at(30)));
  const op=row(next);
  assert.equal(op.status,'unknown');
  assert.equal(op.nextCheck,'identify_movement');
  assert.equal(op.movementId,null);
  assert.ok(op.blockDuplicate&&op.protectCargo&&op.protectShips);
  assert.equal(next.record(attempt()).inserted,false);
  assert.throws(()=>next.record({...attempt(),eventId:'retry',attemptId:'again',recordedAt:at(10)}));
  assert.throws(()=>next.record({...propose('b',[line('job-a')],10),turnId:'other'}),/Tramo/);
  assert.equal(next.review(at(30)).attempts,1);
  assert.equal(next.review(at(30)).deliveries,0);
  assert.deepEqual(next.snapshot(),b.snapshot());
});

test('la hora de consulta separa propuesta, reserva, intento y comprobaciones posteriores',()=>{
  const b=setup('a');
  b.record(link());
  b.record(transport('departure',7));
  b.record(transport('receipt',9));
  assert.deepEqual([0,1,2,5,6,7,9].map(n=>row(b,n).status),
    ['proposed','reserved','unknown','unknown','unknown','sent','delivered']);
  assert.deepEqual(copy(b).review(at(7)),b.review(at(7)));
  assert.equal(row(b).departureConfirmed,true);
  assert.equal(row(b,7).nextCheck,'verify_receipt');
  assert.equal(row(b).nextCheck,null);
  assert.equal(row(b).debitConfirmed,false);
  assert.equal(row(b).protectShips,false);
  assert.throws(()=>b.record(propose('b',[line('job-a')],10)),/Tramo/);
});

test('una reserva caducada sin intento permite replantear, sin revivir la operación antigua',()=>{
  const b=setup();
  b.record(propose());
  b.record(reserve());
  assert.equal(row(b,4).protectCargo,true);
  assert.equal(row(b,5).status,'expired');
  assert.equal(row(b,5).protectCargo,false);
  assert.throws(()=>b.record({...attempt(),recordedAt:at(5)}));
  b.record(propose('b',[line('job-a')],6));
  assert.deepEqual(b.review(at(7)).operations.map(o=>o.status),['expired','proposed']);
});

test('se permite cancelar antes del intento y se impide borrar la incertidumbre después',()=>{
  for(const reserveFirst of [true,false]){
    const b=setup();
    b.record(propose());
    if(reserveFirst)b.record(reserve());
    b.record(cancel);
    assert.equal(row(b).status,'cancelled');
    assert.equal(row(b).blockDuplicate,false);
    assert.throws(()=>b.record({...attempt(),recordedAt:at(4)}));
    b.record(propose('b',[line('job-a')],4));
  }
  assert.throws(()=>setup('a').record(cancel));
});

test('cada tipo de identidad es único dentro de la cuenta y se coteja la referencia anterior',()=>{
  const b=setup();
  assert.throws(()=>b.record(reserve()));
  b.record(propose());
  assert.throws(()=>b.record({...propose('b'),proposalId:'p-a'}));
  b.record(propose('b'));
  assert.throws(()=>b.record({...reserve(),proposalId:'p-b'}));
  assert.throws(()=>b.record(attempt()));
  b.record(reserve());
  assert.throws(()=>b.record({...reserve('b'),reservationId:'r-a'}));
  b.record(reserve('b'));
  assert.throws(()=>b.record({...attempt(),reservationId:'r-b'}));
  b.record({...attempt(),turnId:'next'});
  assert.equal(row(b).turnId,'next');
  assert.throws(()=>b.record({...attempt('b'),attemptId:'i-a'}));
  b.record(attempt('b'));
});

test('dos operaciones idénticas del mismo turno que cubren necesidades distintas son independientes',()=>{
  const b=setup('a','b');
  b.record(link());
  b.record(transport('receipt',9));
  const [a,d]=b.review(at(10)).operations;
  assert.equal(a.turnId,d.turnId);
  assert.deepEqual(a.cargo,d.cargo);
  assert.equal(a.status,'delivered');
  assert.equal(d.status,'unknown');
  assert.ok(d.protectCargo&&d.protectShips);
  assert.equal(d.movementId,null);
});

test('la disponibilidad acreditada del mercante deja sin resolver la carga',()=>{
  const b=setup('a');
  b.record(fact('free',7,{kind:'ships_free',caseId:'i-a',source:'fleet'}));
  const op=row(b);
  assert.equal(op.status,'unknown');
  assert.ok(!op.protectShips&&op.protectCargo&&op.blockDuplicate);
  assert.equal(op.receiptConfirmed,false);
});

test('un débito acreditado no se descuenta por segunda vez ni se cuenta como entrega',()=>{
  const b=setup('a');
  b.record(link());
  b.record(transport('debit',7,'port'));
  const op=row(b);
  assert.ok(op.debitConfirmed&&!op.protectCargo&&op.protectShips&&op.blockDuplicate);
  assert.equal(op.nextCheck,'verify_departure');
  assert.equal(op.status,'unknown');
  assert.equal(op.receiptConfirmed,false);
});

test('una referencia y una ruta coincidente sin enlace no demuestran la atribución',()=>{
  const b=setup('a');
  b.record(fact('ref',5,{kind:'reference',source:'cities',movementId:'move'}));
  b.record(transport('receipt',7));
  assert.equal(row(b).status,'unknown');
  assert.equal(row(b).movementId,null);
  b.record({...link(),recordedAt:at(9)});
  assert.equal(row(b).status,'delivered');
  assert.equal(row(b,8).status,'unknown');
});

test('se reconocen avisos repetidos y pruebas tardías sin duplicar la entrega',()=>{
  const b=setup('a');
  b.record(link());
  const arrival=transport('receipt',8,'cities');
  b.record(arrival);
  assert.equal(b.record(arrival).inserted,false);
  b.record({...arrival,eventId:'same-proof',recordedAt:at(9)});
  b.record(transport('receipt',10));
  b.record({...transport('departure',7),recordedAt:at(12)});
  assert.equal(b.review(at(12)).deliveries,1);
  const op=row(b);
  assert.ok(op.departureConfirmed&&op.receiptConfirmed);
  assert.equal(op.evidence.filter(([s])=>s==='cities').length,1);
  assert.deepEqual(copy(b).review(at(12)),b.review(at(12)));
  const changed=structuredClone(arrival);
  changed.fact.cargo.wood++;
  assert.throws(()=>b.record({...changed,recordedAt:at(14),eventId:'collision'}),/prueba/);
});

test('dos enlaces al mismo movimiento no confirman dos operaciones',()=>{
  const b=setup('a','b');
  b.record(link('a'));
  b.record(link('b'));
  b.record(transport('receipt',9));
  assert.deepEqual(b.review(at(10)).operations.map(o=>o.status),['review','review']);
  assert.equal(b.review(at(10)).deliveries,0);
});

test('una prueba contradictoria mantiene el historial, protege la necesidad y exige revisión',()=>{
  const b=setup('a');
  b.record(link());
  b.record(transport('receipt',9));
  b.record(transport('receipt',10,'cities',{destinationId:'C'}));
  assert.equal(row(b,9).status,'delivered');
  assert.equal(row(b,10).status,'review');
  assert.ok(row(b).blockDuplicate&&row(b).protectCargo);
  assert.equal(b.snapshot().events.length,6);
});

test('un intento fuera de su cuenta o con versión, orden o identidad alterados no se restaura',()=>{
  const saved=setup('a').snapshot();
  for(const name of ['accountId','worldId'])assert.throws(()=>operationBook({...account,[name]:'other'},saved));
  assert.throws(()=>operationBook(account,{...saved,model:'other'}));
  assert.throws(()=>operationBook(account,{...saved,events:saved.events.toReversed()}));
  assert.throws(()=>operationBook(account,{...saved,events:saved.events.slice(1)}));
  const b=operationBook(account,saved);
  const event=saved.events[0];
  event.intent.lines[0].units--;
  assert.throws(()=>b.record(event),/Clave/);
  assert.equal(row(b).cargo.wood,320);
  const report=row(b);
  report.intent.lines[0].units=1;
  assert.equal(row(b).intent.lines[0].units,320);
});

test('la única fuente de un resultado es una prueba admisible, no una etiqueta importada',()=>{
  const b=setup('a');
  const before=b.snapshot();
  for(const f of [
    {...attempt(),kind:'delivered',eventId:'x'},
    fact('x',7,{kind:'link',source:'review',caseId:'i-z',movementId:'m',basis:'test'}),
    fact('x',7,{kind:'ships_free',source:'fleet',caseId:'i-a',observedAt:at(1)}),
    transport('receipt',7,'player'),transport('receipt',7,'cities',{at:at(8)}),
    transport('attempt',7,'ikanager',{caseId:'i-b'}),
    {...transport('receipt',7),operationId:'a'},
    {...transport('receipt',7),recordedAt:at(1)}
  ])assert.throws(()=>b.record(f));
  assert.deepEqual(b.snapshot(),before);
});

test('se valida la intención completa y se rechazan tramos o claves no reproducibles',()=>{
  const b=setup();
  for(const patch of [{resource:'coins'},{needId:''},{total:0},{total:319},{units:0},{units:1.5},
    {offset:-1},{offset:1},{offset:Number.MAX_SAFE_INTEGER},{total:NaN},{units:undefined}]){
    assert.throws(()=>b.record(propose('a',[{...line('job'),...patch}])));
  }
  for(const patch of [{originId:'B'},{destinationId:''},{ships:0},{lines:[]},
    {lines:[line('job'),line('job')]}]) {
    const p=propose();
    Object.assign(p.intent,patch);
    assert.throws(()=>b.record(p));
  }
  for(const patch of [{expiresAt:at(0)},{recordedAt:'ayer'},{operationId:''},
    {stateVersion:null},{turnId:3},{status:'delivered'}]){
    assert.throws(()=>b.record({...propose(),...patch}));
  }
  assert.equal(b.snapshot().events.length,0);
});

test('una colisión en la segunda línea no deja la primera atrapada en una propuesta fallida',()=>{
  const b=setup();
  b.record(propose('a',[line('job',0,100,300)]));
  const mixed=propose('b',[line('j2'),line('job',99,15,300)]);
  assert.throws(()=>b.record(mixed),/Tramo/);
  b.record(propose('b',[line('j2'),line('job',100,100,300)]));
  assert.equal(row(b,0).status,'proposed');
  assert.equal(b.review(at(0)).operations[1].cargo.wood,420);
  assert.throws(()=>b.record(propose('c',[line('job',200,100,400)])),/cambió/);
  const moved=propose('c',[line('job',200,100,300)]);
  moved.intent.destinationId='D';
  assert.throws(()=>b.record(moved),/cambió/);
  assert.equal(b.snapshot().events.length,2);
});

test('todos los solapamientos de una necesidad pequeña se detectan sin bloquear tramos adyacentes',()=>{
  const ranges=[];
  for(let i=0;i<8;i++)for(let j=i+1;j<=8;j++)ranges.push(line('job',i,j-i,8));
  let n=0;
  for(const a of ranges)for(const d of ranges){
    const b=setup();
    b.record(propose('a',[a]));
    const cells=new Set(Array.from({length:a.units},(_,i)=>a.offset+i));
    const overlap=Array.from({length:d.units},(_,i)=>d.offset+i).some(j=>cells.has(j));
    const add=()=>b.record(propose('b',[d]));
    if(overlap)assert.throws(add,/Tramo/);
    else assert.equal(add().inserted,true);
    n++;
  }
  assert.equal(n,1296);
});

function planned() {
  const city=(cityId,specialty,wood,production)=>({cityId,islandId:cityId,specialty,tavern:{actual:10},
    inventory:Object.fromEntries(resources.map(k=>[k,{stock:k==='wood'?wood:k==='wine'?200:0,
      capacity:5000,perHour:k==='wood'?production:0}]))});
  const balance=tradeBalance({cities:[city('A','wine',1000,1),city('B','marble',0,0)],
    horizonMinutes:30,jobs:[{id:'house',kind:'construction',cityId:'B',costs:{wood:250},dueMinutes:30}]});
  return multiTripPlan(balance,{knownAt:at(0),lanes:[{from:'A',to:'B',outboundSeconds:120,open:true}],
    ports:{A:{loadPerMinute:100}},fleet:{availableShips:1,perShip:100}});
}
test('el planificador separa tres expediciones de la misma obra sin crear reservas',()=>{
  const b=setup(),plan=planned(),before=structuredClone(plan);
  const intents=shipmentIntents(plan);
  assert.deepEqual(intents.map(i=>i.lines[0].offset),[0,100,200]);
  for(const [i,intent] of intents.entries())b.record({...propose(String(i)),intent});
  const r=b.review(at(1));
  assert.equal(r.operations.length,3);
  assert.ok(r.operations.every(o=>o.status==='proposed'&&!o.protectShips&&!o.protectCargo));
  assert.equal(r.attempts,0);
  assert.deepEqual(plan,before);
  assert.throws(()=>b.record({...propose('changed'),intent:intents[1]}),/Tramo/);
});
test('el adaptador detecta carga, destinatario y total discrepantes o propiedad externa',()=>{
  for(const patch of [{cargo:{wood:1}},{load:2},{to:'C'},{ownership:'external'}]){
    const p=planned();
    Object.assign(p.voyages[0],patch);
    assert.throws(()=>shipmentIntents(p));
  }
  const p=planned();
  p.voyages.pop();
  assert.throws(()=>shipmentIntents(p));
});
