import test from 'node:test';
import assert from 'node:assert/strict';
import {reservationBook,restoreReservations} from '../src/reservations.mjs';

const account={worldId:'test',accountId:'user'};
const at=m=>'2026-03-01T08:'+String(m).padStart(2,'0')+':00Z';
const route={originId:'A',destinationId:'B'};
const row=(cityId,stock,resource='wood')=>({cityId,resource,stock,capacity:1000,observedAt:at(0)});
const fleet={observedAt:at(0),purchasedShips:1,bonusShips:1,busyShips:0,upgradeLevel:1};
const state=(patch={})=>({...account,recordedAt:at(0),version:7,rulesVersion:'r1',mode:'peace',
  maxAgeSeconds:1800,fleet,balances:[row('A',400),row('B',0)],...patch});
const open=patch=>reservationBook(account,state(patch));
const line=(id,n,resource='wood')=>({needId:id,resource,offset:0,units:n,total:n});
const rank=(kind='construction',basePriority=80)=>({kind,basePriority});
const proposal=(id,n,patch={})=>({kind:'propose',operationId:id,eventId:'p-'+id,proposalId:'q-'+id,
  stateVersion:'7',rulesVersion:'r1',recordedAt:at(0),expiresAt:at(10),ranks:[rank()],
  intent:{...route,ships:1,lines:[line(id,n)]},...patch});
const request=(id,patch={})=>({eventId:'hold-'+id,operationId:id,proposalId:'q-'+id,
  reservationId:'r-'+id,recordedAt:at(1),...route,...patch});
const attempt=(m=2)=>({eventId:'try',kind:'attempt',operationId:'a',
  reservationId:'r-a',attemptId:'i-a',recordedAt:at(m)});
const cancel=(m=2)=>({eventId:'stop',kind:'cancel',operationId:'a',reason:'replan',recordedAt:at(m)});
const proof=(m,kind,source,extras)=>({kind:'evidence',eventId:kind,recordedAt:at(m),
  fact:{kind,source,observedAt:at(m),evidenceId:kind,...extras}});
const link=proof(3,'link','review',{caseId:'i-a',movementId:'m',basis:'Prueba sintética'});
const movement=(m,kind)=>proof(m,kind,'movements',{...route,movementId:'m',cargo:{wood:300}});
function reserved(patch) {
  const book=open(patch);
  book.record(proposal('a',300));
  assert.ok(book.reserveBatch([request('a')])[0].accepted);
  return book;
}
function budget(b,m=1) {
  const {version,balances:[src,dst],fleet,commitments}=b.review(at(m));
  return [version,src.available,dst.space,fleet.availableShips,commitments.length];
}

test('S05 · dos reservas indivisibles, guerra y repetición en ambos órdenes',()=>{
  for(const mode of ['peace','war'])for(const reverse of [false,true]) {
    const b=open({mode});
    b.record(proposal('a',300));
    b.record(proposal('b',250,{ranks:[rank('military',40)]}));
    const inputs=[request('a'),request('b')];
    if(reverse)inputs.reverse();
    const results=b.reserveBatch(inputs);
    const winner=results.findIndex(r=>r.accepted);
    assert.equal(results[winner].operationId,mode==='peace'?'a':'b');
    assert.equal(results[1-winner].reason,'version_conflict');
    assert.deepEqual(budget(b),mode==='peace'?[8,100,700,1,1]:[8,150,750,1,1]);
    const old=b.review(at(1));
    assert.deepEqual(b.reserveBatch([inputs[winner]]),[results[winner]]);
    assert.deepEqual(b.reserveBatch(inputs),results);
    assert.throws(()=>b.reserveBatch([{...inputs[winner],originId:'X'}]),/reutilizada/);
    assert.deepEqual(b.review(at(1)),old);
    const restored=restoreReservations(account,JSON.parse(JSON.stringify(b.snapshot())));
    assert.deepEqual(restored.reserveBatch(inputs),results);
    assert.deepEqual(restored.review(at(1)),old);
  }
});
test('S06 · origen, destino, parcela y propuesta se vuelven a comprobar',()=>{
  for(const [patch,why] of [[{originId:'C'},'origin_changed'],[{destinationId:'C'},'destination_changed'],
    [{slot:'other'},'slot_changed'],[{proposalId:'other'},'proposal_changed']]) {
    const b=open();
    b.record(proposal('a',300,{slot:'P1'}));
    assert.equal(b.reserveBatch([request('a',{slot:'P1',...patch})])[0].reason,why);
    assert.deepEqual(budget(b),[7,400,1000,2,0]);
  }
});
test('S07 · un cálculo reciente no renueva el instante de la lectura',()=>{
  const b=open({balances:[{...row('A',240),observedAt:'2026-03-01T06:30:00Z'},row('B',0)]});
  b.record(proposal('a',150));
  assert.equal(b.reserveBatch([request('a')])[0].reason,'refresh_stock');
  assert.equal(b.review(at(1)).balances[0].fresh,false);
  assert.throws(()=>open({balances:[{...row('A',240),estimate:150}]}));
  assert.deepEqual(budget(b),[7,240,1000,2,0]);
});
test('S08 · la liberación de un mercante no acredita la entrega ni repone el vino',()=>{
  const b=open({balances:[row('A',460,'wine'),row('B',0,'wine')]});
  const intent={...route,ships:1,lines:[line('job',460,'wine')]};
  b.record(proposal('a',460,{intent,ranks:[rank('tavern',90)]}));
  b.reserveBatch([request('a')]);
  b.record(attempt());
  assert.deepEqual(budget(b,15),[9,0,540,1,1]);
  b.record(proof(16,'ships_free','fleet',{caseId:'i-a'}));
  const r=b.review(at(16));
  assert.deepEqual(r.commitments,[{operationId:'a',ships:0,cargo:{wine:460},space:{wine:460}}]);
  assert.deepEqual(budget(b,16),[10,0,540,2,1]);
  assert.equal(r.operations[0].status,'unknown');
  assert.equal(r.deliveries,0);
  assert.deepEqual(restoreReservations(account,b.snapshot()).review(at(16)),r);
  assert.throws(()=>b.record(proposal('b',460,{intent,recordedAt:at(16),expiresAt:at(20)})),/Tramo/);
  assert.throws(()=>b.record(cancel(16)));
});
test('caducidad y cancelación liberan los tres compromisos anteriores al intento',()=>{
  for(const mode of ['expiry','cancel']) {
    const b=reserved();
    if(mode==='cancel')b.record(cancel());
    const m=mode==='cancel'?2:10;
    assert.deepEqual(budget(b,m),[mode==='cancel'?9:8,400,1000,2,0]);
    assert.throws(()=>b.record(attempt(m)));
    assert.ok(b.reserveBatch([request('a')])[0].accepted);
    assert.equal(b.review(at(m)).commitments.length,0);
  }
});
test('una reserva sobre el saldo disponible tras mínimos, compromisos y cargas anteriores',()=>{
  for(const [patch,why] of [
    [{balances:[{...row('A',400),floor:50,held:51},row('B',0)]},'stock_short'],
    [{balances:[row('A',400),{...row('B',700),incoming:1}]},'space_short'],
    [{balances:[row('A',400)]},'refresh_space'],
    [{fleet:{...fleet,busyShips:2}},'fleet_short'],
    [{fleet:{...fleet,observedAt:'2026-03-01T07:31:00Z'}},'refresh_fleet'],
    [{rulesVersion:'r2'},'rules_changed']]) {
    const b=open(patch);
    b.record(proposal('a',300));
    assert.equal(b.reserveBatch([request('a')])[0].reason,why);
    assert.equal(b.review(at(1)).version,7);
  }
  const b=reserved();
  b.record(proposal('b',101,{stateVersion:'8',recordedAt:at(1)}));
  assert.equal(b.reserveBatch([request('b')])[0].reason,'stock_short');
  b.record(proposal('c',100,{stateVersion:'8',recordedAt:at(1)}));
  assert.ok(b.reserveBatch([request('c')])[0].accepted);
  assert.deepEqual(budget(b),[9,0,600,0,2]);
});

test('un fallo de una línea o una flota mal dimensionada deja el resto intacto',()=>{
  for(const [n,ships,why] of [[101,1,'stock_short'],[100,2,'replan_load'],[250,1,'replan_load']]) {
    const b=open({balances:[row('A',400),row('B',0),row('A',100,'wine'),row('B',0,'wine')]});
    const intent={...route,ships,lines:[line('job',300),line('supply',n,'wine')]};
    b.record(proposal('a',300,{intent,ranks:[rank(),rank('tavern',90)]}));
    assert.equal(b.reserveBatch([request('a')])[0].reason,why);
    assert.deepEqual(budget(b),[7,400,1000,2,0]);
  }
});
test('el vencimiento del bonus se aplica al reservar y al volver a comprobar antes del intento',()=>{
  for(const end of [1,2]) {
    const b=open({fleet:{...fleet,busyShips:1,bonusUntil:at(end)}});
    b.record(proposal('a',300));
    const [result]=b.reserveBatch([request('a')]);
    if(end===1)assert.equal(result.reason,'fleet_short');
    else {
      assert.ok(result.accepted);
      assert.throws(()=>b.record(attempt()),/fleet_short/);
      assert.equal(b.review(at(2)).fleet.deficit,1);
    }
    assert.equal(b.review(at(2)).attempts,0);
  }
});
test('una compra entre propuesta y reserva exige recalcular con la nueva versión',()=>{
  const b=open();
  b.record(proposal('a',300));
  b.refresh(state({version:8,recordedAt:at(1),fleet:{...fleet,purchasedShips:3,observedAt:at(1)}}));
  assert.equal(b.reserveBatch([request('a')])[0].reason,'version_conflict');
  assert.deepEqual(budget(b),[8,400,1000,4,0]);
});
test('los cambios de capacidad, modo y saldos se comprueban antes del intento',()=>{
  for(const [patch,why] of [[{fleet:{...fleet,upgradeLevel:2,observedAt:at(2)}},'replan_load'],
    [{mode:'war'},'priority_changed'],[{balances:[row('A',299),row('B',0)]},'stock_short'],
    [{balances:[row('A',400),row('B',701)]},'space_short']]) {
    const b=reserved();
    b.refresh(state({version:9,recordedAt:at(2),...patch}));
    assert.equal(b.review(at(2)).operations[0].revalidate,why);
    assert.throws(()=>b.record(attempt()),new RegExp(why));
    assert.equal(b.review(at(2)).attempts,0);
  }
});
test('una mejora con un viaje incierto conserva el contrato y el número original de mercantes',()=>{
  const b=reserved();
  b.record(attempt());
  b.refresh(state({version:10,recordedAt:at(3),fleet:{...fleet,observedAt:at(3),upgradeLevel:8}}));
  const result=b.review(at(15));
  assert.equal(result.fleet.perShip,660);
  assert.equal(result.fleet.capacity,660);
  assert.equal(result.fleet.reservedShips,1);
  assert.equal(result.operations[0].reservation.perShip,520);
  assert.equal(b.reserveBatch([request('a')])[0].perShip,520);
  assert.deepEqual(b.record(attempt()),{eventId:'try',inserted:false});
  assert.equal(b.review(at(15)).attempts,1);
});
test('el saldo posterior al débito y el espacio tras recepción no se descuentan dos veces',()=>{
  const b=reserved();
  b.record(attempt());
  b.record(link);
  b.record(movement(4,'debit'));
  assert.deepEqual(budget(b,4),[11,100,700,1,1]);
  assert.equal(b.review(at(4)).balances[0].debited,300);
  b.record(movement(5,'departure'));
  b.refresh(state({recordedAt:at(6),version:13,balances:[{...row('A',100),observedAt:at(6)},row('B',0)],
    fleet:{...fleet,busyShips:1,observedAt:at(6)},busyOperations:['a']}));
  assert.deepEqual(budget(b,6),[13,100,700,1,1]);
  assert.equal(b.review(at(6)).balances[0].debited,0);
  assert.equal(b.review(at(6)).fleet.reservedShips,0);
  b.record(movement(7,'receipt'));
  assert.deepEqual(budget(b,7),[14,100,700,1,1]);
  b.refresh(state({recordedAt:at(8),version:15,fleet:{...fleet,observedAt:at(8)},
    balances:[{...row('A',100),observedAt:at(8)},{...row('B',300),observedAt:at(8)}]}));
  const r=b.review(at(8));
  assert.equal(r.deliveries,1);
  assert.equal(r.fleet.availableShips,2);
  assert.equal(r.balances[1].inbound,0);
  assert.equal(r.balances[1].space,700);
  assert.equal(r.commitments.length,0);
  assert.deepEqual(restoreReservations(account,b.snapshot()).review(at(8)),r);
});
test('una previsión, una cuenta distinta o una ocupación sin acreditar no reemplazan la lectura',()=>{
  const b=reserved();
  for(const patch of [{version:7},{worldId:'elsewhere'},{busyOperations:['a']},
    {fleet:{...fleet,changes:[]}},{balances:[row('A',400),row('A',400)]},{balances:[row('A',-1)]},
    {fleet:{perShip:500,availableShips:1}}])
    assert.throws(()=>b.refresh(state({version:9,recordedAt:at(1),...patch})));
  assert.deepEqual(budget(b),[8,100,700,1,1]);
});
test('las referencias, la salida de consulta y el lote no pueden alterar el historial',()=>{
  const reading=state(),b=reservationBook(account,reading),a=proposal('a',300),r=request('a');
  b.record(a);
  a.ranks[0].basePriority=1;
  reading.balances[0].stock=200;
  assert.throws(()=>b.record({kind:'reserve',...r}));
  assert.throws(()=>b.reserveBatch([r,{...r,destinationId:'Z'}]));
  assert.throws(()=>b.reserveBatch([r,request('missing')]));
  assert.deepEqual(budget(b),[7,400,1000,2,0]);
  const out=b.reserveBatch([r,r]);
  out[0].cargo.wood=1;
  r.originId='X';
  b.review(at(1)).balances[0].stock=999;
  assert.equal(b.reserveBatch([request('a')])[0].cargo.wood,300);
  assert.equal(b.review(at(1)).operations[0].priority,80);
  assert.deepEqual(budget(b),[8,100,700,1,1]);
});

test('un origen puede ofrecer sus existencias sin conocer el tope, el receptor requiere espacio probado',()=>{
  const b=reserved({balances:[{...row('A',400),capacity:null},row('B',0)]});
  assert.equal(b.review(at(1)).fleet.reservedShips,1);
  const c=open({balances:[row('A',400),{...row('B',0),capacity:null}]});
  c.record(proposal('a',300));
  assert.equal(c.reserveBatch([request('a')])[0].reason,'refresh_space');
  assert.throws(()=>restoreReservations({...account,worldId:'wrong'},b.snapshot()));
  assert.throws(()=>restoreReservations(account,{...b.snapshot(),storedBalance:10}));
});

test('una propuesta no puede adelantar la versión para esquivar una actualización de flota',()=>{
  const b=open();
  b.record(proposal('a',300,{stateVersion:'8'}));
  b.refresh(state({version:8,recordedAt:at(1),fleet:{...fleet,observedAt:at(1),upgradeLevel:2}}));
  assert.equal(b.reserveBatch([request('a')])[0].reason,'version_conflict');
  assert.equal(b.review(at(1)).commitments.length,0);
});
