import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {exercise,setup} from '../examples/offline-priority.mjs';
import {openOffline,restoreForReview} from '../src/offline-session.mjs';

function fixture(t,options={}) {
  const dir=mkdtempSync(join(tmpdir(),'round-')),sessions=[];
  t.after(()=>{
    for(const s of sessions)s.close();
    rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  const job=setup(dir,options);
  const open=()=>{const s=openOffline(job.ref,job.scope);sessions.push(s);return s;};
  const [a,b]=job.requests;
  return {...job,dir,open,s:open(),a,b};
}

for(const first of [0,1,null])for(const winner of [0,1])
  test('dos escritores · gana '+winner+' · primero '+(first??'indeterminado'),async()=>{
    const priorities=winner===0?[90,50]:[50,90];
    const {view,results,responses}=await exercise({version:7,priorities},first);
    assert.deepEqual(view.operations.map(o=>o.priority),priorities);
    assert.equal(responses.filter(x=>x.synchronized).length,1);
    assert.equal(responses.filter(x=>x.result.status==='queued').length,1);
    assert.equal(view.version,8);
    assert.equal(view.commitments.length,1);
    assert.equal(view.fleet.reservedShips,1);
    assert.equal(view.balances[0].available,winner===0?180:250);
    assert.equal(view.balances[1].inbound,winner===0?420:350);
    assert.equal(results[winner].status,'reserved');
    const pending=results[1-winner],op=view.operations[1-winner];
    assert.deepEqual([pending.status,pending.reason,pending.versionConflict],['deferred','stock_short',true]);
    assert.deepEqual([op.status,op.reservationId,op.next,op.blockDuplicate],['deferred',null,'revalidate',true]);
    assert.deepEqual(pending.cargo,{});
    assert.equal(pending.ships,0);
    assert.equal(view.attempts,0);
  });

test('un proceso desaparece y vuelve · la espera sobrevive y no consume saldo',t=>{
  const {s,a,b,open,scope,at,dir}=fixture(t);
  const queued=s.reserve(a);
  assert.equal(queued.status,'queued');
  const cut=s.exportCut();
  s.close();
  const next=open();
  assert.deepEqual(next.reserve(a),queued);
  assert.deepEqual(next.exportCut(),cut);
  const view=next.review(at(2));
  assert.deepEqual(view.commitments,[]);
  assert.deepEqual(view.round.submitted,['A']);
  assert.deepEqual(restoreForReview(join(dir,'read.sqlite'),scope,cut.copy,at(2),cut.anchor).view,view);
  assert.ok(next.reserve(b).accepted);
  assert.equal(next.reserve(a).status,'deferred');
});

test('la pospuesta conserva identidad, se revalida y puede reservar solo tras recuperar recursos',t=>{
  const {s,a,b,at,page,open}=fixture(t);
  s.reserve(b);
  const before=s.reserve(a);
  assert.equal(before.status,'deferred');
  const {roundId,...single}=a;
  assert.throws(()=>s.reserve({...single,reservationId:'bypass'}),/ronda/);
  const retry=(session,id,t,version)=>{
    session.beginRound({roundId:id,operationIds:['A'],recordedAt:at(t),expectedVersion:version});
    return session.reserve({...a,roundId:id,eventId:'e-'+id,reservationId:'r-'+id,recordedAt:at(t)});
  };
  assert.equal(retry(s,'again',3,2).status,'deferred');
  const renewed=structuredClone(page);
  renewed.captureId='renewed';
  renewed.recordedAt=renewed.fleet.observedAt=at(4);
  renewed.cities[0].stocks.wine=900;
  for(const city of renewed.cities)for(const path of Object.keys(city.field_times))city.field_times[path]=at(4);
  s.capture(renewed);
  s.close();
  const other=open();
  assert.equal(other.review(at(4)).operations[0].status,'deferred');
  assert.equal(retry(other,'renew',5,3).status,'reserved');
  const v=other.review(at(5));
  assert.deepEqual(v.operations.map(o=>o.status),['reserved','reserved']);
  assert.equal(v.balances[0].available,130);
  assert.equal(v.operations[0].cargo.wine,420);
  assert.deepEqual(other.reserve(a),before);
  assert.equal(other.review(at(5)).commitments.length,2);
});

test('el último registro y todas las adjudicaciones se revierten juntos',t=>{
  const {s,a,b,ref}=fixture(t);
  s.reserve(a);
  const before=s.exportCut(),db=new DatabaseSync(ref.file);
  try {
    db.exec("CREATE TRIGGER stop BEFORE INSERT ON offline_commitments BEGIN SELECT RAISE(ABORT,'fallo'); END");
    assert.throws(()=>s.reserve(b),/fallo/);
    assert.deepEqual(s.exportCut(),before);
    assert.equal(s.reservationStatus(a.reservationId).status,'queued');
    assert.equal(s.reservationStatus(b.reservationId),null);
    db.exec('DROP TRIGGER stop');
    assert.ok(s.reserve(b).accepted);
  } finally {db.close();}
});

test('ni la espera ni el aplazamiento dan permiso para iniciar el viaje',async t=>{
  const {s,a,b,scope,at}=fixture(t);
  s.reserve(a);
  const submit=async(status,next)=>{
    const before=s.exportCut(),v=s.review(at(3)),op=v.operations[0];
    const request={worldId:scope.worldId,accountId:scope.accountId,operationId:a.operationId,
      proposalId:a.proposalId,reservationId:a.reservationId,eventId:'attempt-event',attemptId:'try-A',
      turnId:op.turnId,intent:op.intent,expectedVersion:v.version,rulesVersion:op.rulesVersion};
    const result=await s.tryOnce(request,at(3),()=>assert.fail('El simulador no debe iniciarse'));
    assert.deepEqual(result,{outcome:'blocked',reason:'inactive',status,next});
    assert.deepEqual(s.exportCut(),before);
  };
  await submit('queued','await_round');
  s.reserve(b);
  await submit('deferred','revalidate');
  const receipt=JSON.parse(s.checkpoint()).entries.at(-1);
  assert.deepEqual(receipt.settlement,[a,b].map(r=>s.reservationStatus(r.reservationId)));
});

test('la prioridad efectiva en guerra y el desempate no dependen de la llegada',t=>{
  for(const [options,winner] of [[{priorities:[75,75]},'A'],
    [{mode:'war',resource:'wood',kinds:['military','construction'],priorities:[10,99]},'A'],
    [{priorities:[75,75],expires:[60,30]},'B']]) {
    const {s,a,b,at}=fixture(t,options);
    s.reserve(b);s.reserve(a);
    assert.equal(s.review(at(3)).commitments[0].operationId,winner);
  }
});

test('con espacio, flota y saldo suficientes pueden reservar ambas',t=>{
  const {s,a,b,at}=fixture(t,{stock:900});
  s.reserve(a);s.reserve(b);
  const view=s.review(at(2));
  assert.equal(view.commitments.length,2);
  assert.equal(view.balances[0].available,130);
  assert.equal(view.balances[1].inbound,770);
  assert.equal(view.fleet.availableShips,0);
});

test('una solicitud inviable no retiene el recurso de la siguiente',t=>{
  const {s,a,b,at}=fixture(t,{stock:300,loads:[150,450]});
  s.reserve(a);s.reserve(b);
  assert.equal(s.reservationStatus(a.reservationId).status,'reserved');
  assert.equal(s.reservationStatus(b.reservationId).versionConflict,false);
  assert.equal(s.review(at(3)).balances[0].available,150);
});

test('se comprueba la flota restante después de la primera reserva',t=>{
  const {s,a,b}=fixture(t,{stock:900,ships:1});
  s.reserve(b);
  assert.equal(s.reserve(a).reason,'fleet_short');
});

test('el segundo proceso solo puede usar el espacio que queda en destino',t=>{
  const {s,a,b,at}=fixture(t,{stock:900,initial:600});
  s.reserve(a);
  s.reserve(b);
  assert.equal(s.reservationStatus(a.reservationId).reason,'space_short');
  assert.equal(s.review(at(3)).balances[1].space,250);
});

test('no se puede alterar la prioridad, la composición o la ruta de la ronda',t=>{
  const {s,a,b,at}=fixture(t);
  const before=s.exportCut(),{roundId,...simple}=a;
  for(const invalid of [{...a,priority:100},{...a,roundId:'other'},simple,
    {...a,originId:'C'},{...a,slot:'x'}])assert.throws(()=>s.reserve(invalid));
  assert.deepEqual(s.exportCut(),before);
  s.reserve(a);
  assert.throws(()=>s.reserve({...a,reservationId:'second'}));
  assert.throws(()=>s.reserve({...b,eventId:a.eventId}));
  assert.throws(()=>s.reserve({...b,reservationId:a.reservationId}));
  s.withdrawRound({roundId,recordedAt:at(3)});
  assert.equal(s.review(at(3)).commitments.length,0);
  assert.equal(s.reserve(a).reason,'round_withdrawn');
});

test('un cambio de versión durante la espera exige renovar la decisión',t=>{
  const {s,a,b,at,page}=fixture(t);
  s.reserve(a);
  const capture=structuredClone(page);
  capture.captureId='next';
  capture.recordedAt=at(3);
  s.capture(capture);
  assert.equal(s.reserve({...b,recordedAt:at(4)}).reason,'version_conflict');
  assert.equal(s.reserve(a).reason,'version_conflict');
  assert.deepEqual(s.review(at(4)).commitments,[]);
});

test('al cerrar se revalidan caducidad y vigencia, también para el primero en llegar',t=>{
  const {s,a,b,at}=fixture(t,{expires:[2000,2000]});
  s.reserve(a);
  assert.equal(s.reserve({...b,recordedAt:at(1800)}).reason,'refresh_stock');
  assert.equal(s.reserve(a).reason,'refresh_stock');
  assert.deepEqual(s.review(at(1800)).commitments,[]);
  const f=fixture(t,{expires:[60,3]});
  f.s.reserve(f.b);
  assert.equal(f.s.reserve({...f.a,recordedAt:at(3)}).status,'reserved');
  assert.equal(f.s.review(at(3)).operations[1].status,'expired');
});
