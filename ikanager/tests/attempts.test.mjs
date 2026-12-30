import test from 'node:test';
import assert from 'node:assert/strict';
import {assertInterrupted} from '../examples/interrupt.mjs';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,readFileSync,appendFileSync,existsSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {fork,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createAttemptJournal,openAttemptJournal} from '../src/attempt-journal.mjs';
import {reservationBook} from '../src/reservations.mjs';
import {account,at,prepared,reading,route,transport} from '../examples/attempt-case.mjs';

const worker=fileURLToPath(new URL('./attempt-worker.mjs',import.meta.url));
const noCall=()=>assert.fail('El simulador no debía recibir esta operación');
function setup(t,initial) {
  const dir=mkdtempSync(join(tmpdir(),'attempt-'));
  const file=join(dir,'journal.sqlite'),trace=join(dir,'calls');
  const {snapshot,command}=prepared();
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  createAttemptJournal(file,account,initial??snapshot);
  const open=()=>openAttemptJournal(file,account);
  const calls=()=>existsSync(trace)?readFileSync(trace,'utf8').trim().split('\n'):[];
  return {dir,file,trace,open,calls,command};
}
function evidence(m,kind,source,details) {
  return {kind:'evidence',eventId:'proof-'+kind,recordedAt:at(m),
    fact:{kind,source,observedAt:at(m),evidenceId:kind,...details}};
}
const link=evidence(4,'link','review',{caseId:'i-one',movementId:'m',basis:'Cotejo de prueba'});
const fact=(minute,kind)=>evidence(minute,kind,'movements',{...route,movementId:'m',cargo:{wood:320}});

for(const stage of ['before_commit','after_commit','after_call']) {
  test('corte real del proceso en '+stage+' y dos reaperturas',async t=>{
    const {file,trace,open,calls,command}=setup(t);
    const child=spawnSync(process.execPath,[worker,file,trace,stage],{encoding:'utf8',timeout:20000});
    assertInterrupted(child,stage);
    const before=stage==='before_commit';
    assert.deepEqual(calls(),stage==='after_call'?[command.attemptId]:[]);
    for(let i=0;i<2;i++) {
      const journal=open();
      try {
        const view=journal.review(at(3+i));
        const first=before&&i===0;
        assert.equal(view.attempts,first?0:1);
        assert.equal(view.operations[0].next,first?'first_attempt':'identify_movement');
        assert.equal(view.deliveries,0);
        const decision=await journal.tryOnce(command,at(3+i),r=>appendFileSync(trace,r.request.attemptId+'\n'));
        assert.equal(decision.outcome,first?'started':'replay');
        assert.equal(journal.review(at(4)).attempts,1);
        assert.equal(journal.review(at(4)).sequence,1);
        assert.deepEqual(calls(),stage==='after_commit'?[]:[command.attemptId]);
      } finally {journal.close();}
    }
  });
}

test('dos procesos que ya han abierto el mismo diario solo llaman una vez al simulador',async t=>{
  const {file,trace,calls,open,command}=setup(t);
  const children=[0,1].map(()=>fork(worker,[file,trace,'race'],{timeout:20000,execArgv:[]}));
  t.after(()=>children.forEach(child=>{if(child.exitCode==null)child.kill();}));
  const exits=children.map(c=>once(c,'exit'));
  const receive=async c=>(await once(c,'message'))[0];
  assert.deepEqual(await Promise.all(children.map(receive)),['ready','ready']);
  const outcomes=children.map(receive);
  for(const c of children)c.send('go');
  assert.deepEqual((await Promise.all(exits)).map(x=>x[0]),[0,0]);
  assert.deepEqual((await Promise.all(outcomes)).sort(),['replay','started']);
  assert.deepEqual(calls(),[command.attemptId]);
  const journal=open();
  try {assert.equal(journal.review(at(3)).attempts,1);} finally {journal.close();}
});

test('un segundo lector ve el intento confirmado antes de que se ejecute la simulación',async t=>{
  const {command,open}=setup(t);
  const a=open(),b=open();
  try {
    let calls=0;
    const run=await a.tryOnce(command,at(2),async receipt=>{
      calls++;
      const v=b.review(at(2));
      assert.equal(v.operations[0].status,'unknown');
      assert.deepEqual(v.operations[0].attemptReceipt,receipt);
      receipt.request.intent.ships=99;
      assert.equal((await b.tryOnce(command,at(2),noCall)).outcome,'replay');
      return {success:true,delivered:true};
    });
    assert.equal(run.outcome,'started');
    assert.equal(calls,1);
    assert.deepEqual(run.receipt.request,command);
    assert.equal(run.receipt.perShip,540);
    assert.equal(run.receipt.reservationVersion,8);
    assert.deepEqual(run.receipt.cargo,{wood:320});
    const v=a.review(at(11));
    assert.equal(v.deliveries,0);
    assert.equal(v.operations[0].status,'unknown');
    assert.equal(v.balances[0].available,680);
    assert.equal(v.fleet.availableShips,0);
    assert.equal(v.operations[0].attemptReceipt.request.intent.ships,1);
  } finally {a.close();b.close();}
});

test('la pérdida de respuesta no habilita otra orden con la misma clave ni con claves nuevas',async t=>{
  const {open,command}=setup(t);
  const a=open();
  try {
    await assert.rejects(a.tryOnce(command,at(2),async()=>{throw Error('interrupción');}),/interrupción/);
    const before=a.review(at(20));
    const r=await a.tryOnce(command,at(20),noCall);
    assert.equal(r.outcome,'replay');
    assert.equal(r.receipt.recordedAt,at(2));
    assert.equal(r.next,'identify_movement');
    const changed={...command,eventId:'other',attemptId:'new',turnId:'another-group',expectedVersion:9};
    assert.equal((await a.tryOnce(changed,at(20),noCall)).reason,'already_attempted');
    for(const patch of [{turnId:'bad'},{intent:{...command.intent,originId:'C'}},{expectedVersion:9}])
      await assert.rejects(a.tryOnce({...command,...patch},at(20),noCall),/clave/);
    assert.throws(()=>a.record({kind:'cancel',recordedAt:at(20),operationId:'one',reason:'timeout',
      eventId:'abandon'}));
    const other=transport('other',9,20).proposal;
    assert.throws(()=>a.record({...other,intent:command.intent,expiresAt:at(25)}),/Tramo/);
    assert.deepEqual(a.review(at(20)),before);
  } finally {a.close();}
});

test('se contrasta la identidad, el manifiesto entero y las versiones en cada primer intento',async t=>{
  const {open,command}=setup(t);
  const a=open();
  try {
    for(const [patch,why] of [[{proposalId:'other'},'reservation_changed'],
      [{reservationId:'other'},'reservation_changed'],[{slot:'P2'},'transport_changed'],
      [{intent:{...command.intent,destinationId:'C'}},'transport_changed'],
      [{intent:{...command.intent,ships:2}},'transport_changed'],
      [{intent:{...command.intent,lines:[{...command.intent.lines[0],units:319}]}},'transport_changed'],
      [{expectedVersion:7},'version_conflict'],[{rulesVersion:'other'},'rules_changed']]) {
      const result=await a.tryOnce({...command,...patch},at(2),noCall);
      assert.equal(result.outcome,'blocked');
      assert.equal(result.reason,why);
    }
    for(const patch of [{accountId:'other'},{worldId:'elsewhere'},{intent:{}},{operationId:'missing'},
      {eventId:'proposal-one'},{attemptId:''},{extra:1},{turnId:null}])
      await assert.rejects(a.tryOnce({...command,...patch},at(2),noCall));
    assert.equal(a.review(at(2)).sequence,0);
    assert.equal((await a.tryOnce(command,at(2),()=>{})).outcome,'started');
  } finally {a.close();}
});

test('la propuesta caducada o cancelada y el registro directo no autorizan un intento',async t=>{
  for(const cancel of [true,false]) {
    const {open,command}=setup(t);
    const a=open();
    try {
      if(cancel)a.record({kind:'cancel',operationId:'one',recordedAt:at(2),eventId:'cancel',reason:'otra obra'});
      assert.throws(()=>a.record({kind:'attempt',...command}),/vía/);
      const result=await a.tryOnce(command,at(cancel?3:8),noCall);
      assert.equal(result.reason,'inactive');
      assert.equal(result.status,cancel?'cancelled':'expired');
      assert.equal(result.next,'replan');
      assert.equal(a.review(at(8)).commitments.length,0);
    } finally {a.close();}
  }
});

test('se vuelve a comprobar flota, modo, vigencia de lecturas y espacio al guardar',async t=>{
  const s=reading();
  for(const [patch,why] of [
    [{fleet:{...s.fleet,upgradeLevel:3}},'replan_load'],
    [{fleet:{...s.fleet,busyShips:1,bonusUntil:at(3)}},'fleet_short'],
    [{mode:'war'},'priority_changed'],[{maxAgeSeconds:180},'refresh_fleet'],
    [{maxAgeSeconds:180,fleet:{...s.fleet,observedAt:at(2)}},'refresh_stock'],
    [{balances:[{...s.balances[0],stock:200},s.balances[1]]},'stock_short'],
    [{balances:[s.balances[0],{...s.balances[1],stock:1200}]},'space_short'],
    [{rulesVersion:'r2'},'rules_changed']]) {
    const {command,open}=setup(t);
    const a=open();
    a.refresh({...s,version:9,recordedAt:at(2),...patch});
    a.close();
    const b=open();
    try {
      const r=await b.tryOnce({...command,expectedVersion:9},at(3),noCall);
      assert.equal(r.reason,why);
      assert.equal(b.review(at(3)).attempts,0);
    } finally {b.close();}
  }
});

test('una reserva revalidada después de una compra exige la versión vigente',async t=>{
  const {command,open}=setup(t);
  const a=open(),b=open();
  try {
    const s=reading();
    b.refresh({...s,version:9,recordedAt:at(2),fleet:{...s.fleet,purchasedShips:4,observedAt:at(2)}});
    const stale=await a.tryOnce(command,at(2),noCall);
    assert.equal(stale.reason,'version_conflict');
    assert.equal(stale.next,'refresh_request');
    const d=await a.tryOnce({...command,expectedVersion:9},at(2),()=>{});
    assert.equal(d.receipt.fleetObservedAt,at(2));
    assert.equal(b.review(at(2)).fleet.availableShips,4);
  } finally {a.close();b.close();}
});

test('S03 · recuperar dos veces y acreditar salida y recepción una sola vez',async t=>{
  const {command,open}=setup(t);
  let a=open();
  await a.tryOnce(command,at(2),()=>{});
  const pending=a.review(at(3));
  a.close();
  for(let n=0;n<2;n++) {
    a=open();
    assert.deepEqual(a.review(at(3)),pending);
    assert.equal((await a.tryOnce(command,at(3),noCall)).outcome,'replay');
    a.close();
  }
  for(const entry of [link,fact(5,'departure'),fact(6,'receipt')]) {
    a=open();
    assert.equal(a.record(entry).inserted,true);
    a.close();
    a=open();
    assert.equal(a.record(entry).inserted,false);
    if(entry.fact.kind==='departure')assert.equal(a.review(at(5)).operations[0].next,'verify_receipt');
    a.close();
  }
  a=open();
  try {
    const v=a.review(at(11));
    assert.deepEqual([v.attempts,v.deliveries,v.sequence,v.operations[0].next],[1,1,4,'complete']);
    assert.equal(v.balances[0].reserved,0);
    assert.equal(v.balances[0].debited,320);
    assert.equal(v.balances[1].inbound,320);
    assert.equal((await a.tryOnce(command,at(11),noCall)).status,'delivered');
  } finally {a.close();}
});
test('S04 · dos cargas idénticas del mismo turno conservan resultados independientes',async t=>{
  const {open,command}=setup(t,reservationBook(account,reading()).snapshot());
  const a=open();
  try {
    const x=transport(),y=transport('two',9,2);
    for(const [m,v] of [[2,x],[3,y]]) {
      a.record(v.proposal);
      assert.ok(a.reserveBatch([v.reservation])[0].accepted);
      assert.ok(a.reserveBatch([v.reservation])[0].accepted);
      await a.tryOnce(v.command,at(m),()=>{});
    }
    a.record(link);
    a.record(fact(5,'departure'));
    a.record(fact(6,'receipt'));
    const v=a.review(at(7));
    assert.equal(v.sequence,9);
    assert.deepEqual(v.operations.map(o=>o.status),['delivered','unknown']);
    assert.equal(v.deliveries,1);
    assert.equal(v.fleet.reservedShips,1);
    assert.equal(v.balances[0].reserved,320);
    await assert.rejects(a.tryOnce({...y.command,attemptId:command.attemptId},at(7),noCall),/clave/);
    assert.equal((await a.tryOnce(y.command,at(7),noCall)).next,'identify_movement');
  } finally {a.close();}
  const b=open();
  try {assert.deepEqual(b.review(at(7)).operations.map(o=>o.next),['complete','identify_movement']);}
  finally {b.close();}
});
test('una duda heredada de H2.2 nunca se interpreta como una autorización pendiente',async t=>{
  const {proposal,reservation,command}=transport(),b=reservationBook(account,reading());
  b.record(proposal);
  b.reserveBatch([reservation]);
  b.record({kind:'attempt',eventId:'other-id',attemptId:'inherited',operationId:command.operationId,
    reservationId:command.reservationId,recordedAt:at(2)});
  const a=setup(t,b.snapshot()).open();
  try {
    const r=await a.tryOnce(command,at(5),noCall);
    assert.equal(r.reason,'already_attempted');
    assert.equal(a.review(at(5)).sequence,0);
  } finally {a.close();}
});

test('fallo de escritura antes de confirmar conserva la reserva y evita la llamada',async t=>{
  const {command,file,open}=setup(t);
  const db=new DatabaseSync(file);
  db.exec("CREATE TRIGGER stop_update BEFORE UPDATE ON journal BEGIN SELECT RAISE(ABORT,'fallo'); END");
  const a=open();
  try {
    await assert.rejects(a.tryOnce(command,at(2),noCall),/fallo/);
    assert.equal(a.review(at(2)).sequence,0);
    assert.equal(a.review(at(2)).operations[0].status,'reserved');
    db.exec('DROP TRIGGER stop_update');
    assert.equal((await a.tryOnce(command,at(3),()=>{})).outcome,'started');
  } finally {a.close();db.close();}
});
test('un diario perdido, inválido o de otra cuenta nunca se reemplaza por uno vacío',t=>{
  const {file,dir}=setup(t),{snapshot}=prepared();
  const missing=join(dir,'missing.sqlite');
  assert.throws(()=>openAttemptJournal(missing,account));
  assert.equal(existsSync(missing),false);
  assert.throws(()=>createAttemptJournal(file,account,snapshot));
  assert.throws(()=>openAttemptJournal(file,{...account,accountId:'other'}));
  assert.throws(()=>createAttemptJournal(missing,{...account,worldId:'wrong'},snapshot));
  assert.equal(existsSync(missing),false);
  writeFileSync(missing,'unrelated');
  assert.throws(()=>openAttemptJournal(missing,account));
  assert.equal(readFileSync(missing,'utf8'),'unrelated');
});
test('una fila omitida, una clave manipulada y una modificación de la lectura detienen el arranque',async t=>{
  for(const sql of ["DELETE FROM entries","UPDATE entries SET operation_id='other'",
    "UPDATE journal SET seed=replace(seed,'1000','900')","UPDATE journal SET last_seq=2",
    "UPDATE entries SET payload=replace(payload,'540','500')","UPDATE journal SET model='other'"]) {
    const {open,file,command}=setup(t);
    const a=open();
    await a.tryOnce(command,at(2),()=>{});
    a.close();
    const db=new DatabaseSync(file);
    db.exec(sql);
    db.close();
    assert.throws(open);
  }
});
test('liberar solo la flota nunca permite repetir ni confirmar la mercancía',async t=>{
  const {open,command}=setup(t);
  const a=open();
  try {
    await a.tryOnce(command,at(2),()=>{});
    a.record(evidence(3,'ships_free','fleet',{caseId:command.attemptId}));
    const v=a.review(at(4));
    assert.deepEqual([v.fleet.reservedShips,v.balances[0].reserved,v.deliveries],[0,320,0]);
    assert.equal((await a.tryOnce(command,at(7),noCall)).outcome,'replay');
    assert.equal(v.operations[0].next,'identify_movement');
  } finally {a.close();}
});
test('las pruebas contradictorias mantienen el bloqueo y piden revisión',async t=>{
  const {open,command}=setup(t);
  const a=open();
  try {
    await a.tryOnce(command,at(2),()=>{});
    a.record(link);
    const receipt=fact(6,'receipt');
    receipt.fact.destinationId='other';
    a.record(receipt);
    assert.equal(a.review(at(7)).operations[0].status,'review');
    assert.equal((await a.tryOnce(command,at(7),noCall)).next,'resolve_conflict');
  } finally {a.close();}
});

test('un intento omitido por el almacén aborta incluso si la sentencia no lanza un error',async t=>{
  const {open,file,command}=setup(t);
  const db=new DatabaseSync(file);
  db.exec('CREATE TRIGGER skip BEFORE INSERT ON entries BEGIN SELECT RAISE(IGNORE); END');
  db.close();
  const a=open();
  try {
    await assert.rejects(a.tryOnce(command,at(2),noCall),/Entrada sin confirmar/);
    assert.equal(a.review(at(2)).attempts,0);
  } finally {a.close();}
});
test('un fallo del simulador después de la escritura conserva una única decisión al recuperar',async t=>{
  const {open,command}=setup(t);
  const a=open();
  try {
    await assert.rejects(a.tryOnce(command,at(2),()=>{throw Error('interrupción');}),/interrupción/);
    await assert.rejects(a.tryOnce({...command,attemptId:'new',eventId:'other'},at(0),noCall),/Corte/);
    assert.equal(a.review(at(2)).sequence,1);
  } finally {a.close();}
  const b=open();
  try {
    const replay=await b.tryOnce(command,at(3),noCall);
    assert.equal(replay.outcome,'replay');
    assert.equal(replay.status,'unknown');
  } finally {b.close();}
});
