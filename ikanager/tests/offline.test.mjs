import test from 'node:test';
import {assertInterrupted} from '../examples/interrupt.mjs';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,readFileSync,writeFileSync,existsSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {scenario} from '../examples/offline-case.mjs';
import {digest} from '../src/session-recovery.mjs';
import {createOffline,openOffline,restoreForReview,readArchive,inspectCopy} from '../src/offline-session.mjs';

function fixture(t,example=scenario()){
  const dir=mkdtempSync(join(tmpdir(),'offline-test-'));
  const sessions=[];
  t.after(()=>{
    for(const session of sessions)session.close();
    rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  const file=join(dir,'live.sqlite');
  const ref=createOffline(file,example.scope,example.rules);
  function open(copy){
    const s=openOffline(ref,example.scope,copy);
    sessions.push(s);
    return s;
  }
  const session=open();
  return {...example,dir,file,ref,open,session};
}

function balance(view){
  const [a,b]=view.balances;
  return [a.available,b.space,view.fleet.availableShips];
}

test('simular, reservar, interrumpir, reabrir y reconstruir dos veces a igual instante',async t=>{
  const {session:s,scope,open,page,simulation,plan,reservation,request,at,dir}=fixture(t);
  s.capture(page);
  const initial=s.review(at(1));
  assert.deepEqual(balance(initial),[900,940,1]);
  for(let i=0;i<2;i++){
    const result=s.simulate(simulation);
    assert.deepEqual([result.originUnits,result.destinationUnits],[570,490]);
    assert.deepEqual(s.review(at(1)),initial);
  }
  s.propose(plan);
  assert.deepEqual(balance(s.review(at(1))),[900,940,1]);
  assert.ok(s.reserve(reservation).accepted);
  const reserved=s.review(at(2));
  assert.deepEqual(balance(reserved),[570,610,0]);
  let calls=0;
  await assert.rejects(s.tryOnce(request,at(3),()=>{calls++;throw Error('corte');}),/corte/);
  const cut=s.review(at(90)),copy=s.checkpoint(),anchor=s.position();
  assert.equal(cut.attempts,1);
  assert.equal(cut.deliveries,0);
  assert.equal(cut.operations[0].status,'unknown');
  assert.equal(cut.operations[0].next,'identify_movement');
  assert.equal(cut.operations[0].blockDuplicate,true);
  assert.deepEqual(cut.operations[0].attemptReceipt.request,request);
  assert.deepEqual(balance(cut),balance(reserved));
  assert.deepEqual(cut.commitments,[{operationId:'op-1',ships:1,cargo:{wine:330},space:{wine:330}}]);
  s.close();
  const next=open();
  assert.deepEqual(next.review(at(90)),cut);
  assert.equal((await next.tryOnce(request,at(90),()=>calls++)).outcome,'replay');
  assert.equal((await next.tryOnce({...request,attemptId:'other'},at(90),()=>calls++)).reason,'already_attempted');
  assert.throws(()=>next.propose({...plan,eventId:'p2',operationId:'op-2',proposalId:'plan-2',
    stateVersion:'3',recordedAt:at(90),expiresAt:at(120),turnId:'other'}),/Tramo/);
  assert.equal(next.checkpoint(),copy);
  for(const name of ['a','b']){
    const target=join(dir,name);
    mkdirSync(target);
    const out=join(target,'restored.sqlite');
    const r=restoreForReview(out,scope,copy,at(90),anchor);
    assert.equal(r.canWrite,false);
    assert.deepEqual(r.view,cut);
    assert.deepEqual(readArchive(out,scope,at(90),anchor),r);
  }
  assert.equal(calls,1);
});

test('la pérdida de una reserva materializada impide reutilizarla',t=>{
  const {session:s,page,plan,reservation,file,at}=fixture(t);
  s.capture(page);
  s.propose(plan);
  s.reserve(reservation);
  const db=new DatabaseSync(file);
  assert.equal(db.prepare('DELETE FROM offline_commitments').run().changes,1);
  db.close();
  assert.throws(()=>s.review(at(3)),/Proyección/);
});

function prepare(t,example) {
  const f=fixture(t,example);
  f.session.capture(f.page);
  f.session.propose(f.plan);
  assert.ok(f.session.reserve(f.reservation).accepted);
  return f;
}

for(const mode of ['before','after','called'])test('cierre forzado del proceso · '+mode,async t=>{
  const {session:s,scope,ref,request,dir,open,at,file}=prepare(t);
  const old=s.checkpoint();
  s.close();
  writeFileSync(join(dir,'worker.json'),JSON.stringify({ref,scope,request,at:at(3)}));
  const child=spawnSync(process.execPath,[fileURLToPath(new URL('./offline-worker.mjs',import.meta.url)),
    dir,mode],{encoding:'utf8',timeout:15000});
  if(child.error)throw child.error;
  assertInterrupted(child,mode);
  const next=open(),v=next.review(at(20));
  const committed=mode==='before'?0:1;
  assert.equal(v.attempts,committed);
  assert.equal(v.deliveries,0);
  assert.equal(v.sequence,3+committed);
  assert.equal(v.operations[0].status,committed?'unknown':'reserved');
  assert.deepEqual(balance(v),[570,610,0]);
  const db=new DatabaseSync(file,{readOnly:true});
  assert.equal(db.prepare('SELECT count(*) n FROM shipment_evidence').get().n,committed);
  db.close();
  if(committed) {
    const retried=await next.tryOnce(request,at(90),()=>assert.fail('Llamada repetida'));
    assert.equal(retried.outcome,'replay');
    assert.deepEqual(retried.receipt,v.operations[0].attemptReceipt);
  } else {
    assert.equal(next.checkpoint(),old);
    const expired=await next.tryOnce(request,at(90),()=>assert.fail('Reserva vencida'));
    assert.equal(expired.reason,'inactive');
  }
  const path=join(dir,'calls');
  assert.equal(existsSync(path)?readFileSync(path,'utf8'):'',mode==='called'?'try-1\n':'');
});

test('la sesión atrasada solo puede sincronizarse, nunca adelantar la copia',async t=>{
  const {session:s,request,open,at}=prepare(t);
  const copy=s.checkpoint();
  await s.tryOnce(request,at(3),()=>{});
  const other=open(copy);
  assert.equal(other.review(at(4)).next,'synchronize');
  assert.throws(()=>other.checkpoint(),{code:'stale_session'});
  await assert.rejects(other.tryOnce(request,at(4),()=>assert.fail()),{code:'stale_session'});
  assert.deepEqual(other.synchronize(at(4)),s.review(at(4)));
  assert.equal((await other.tryOnce(request,at(4),()=>assert.fail())).outcome,'replay');
});

test('idempotencia de lectura, propuesta, reserva, intento y colisión de claves',async t=>{
  const {session:s,page,plan,reservation,request,at}=prepare(t);
  const initial=s.review(at(2));
  assert.equal(s.capture({...page,recordedAt:at(3)}).version,1);
  assert.throws(()=>s.capture({...page,fleet:{...page.fleet,busyShips:1}}),/reutilizada/);
  assert.equal(s.propose(plan).eventId,plan.eventId);
  assert.equal(s.reserve(reservation).version,2);
  assert.throws(()=>s.reserve({...reservation,destinationId:'elsewhere'}),/reutilizada/);
  assert.deepEqual(s.review(at(2)),initial);
  await s.tryOnce(request,at(3),()=>{});
  await assert.rejects(s.tryOnce({...request,eventId:'other'},at(4),()=>assert.fail()),/clave/i);
  assert.equal(s.review(at(4)).sequence,4);
});

test('un fallo del control revierte a la vez el diario, la evidencia y la reserva',async t=>{
  const {session:s,ref,request,at}=prepare(t);
  const old=s.checkpoint();
  const db=new DatabaseSync(ref.file+'.head.sqlite');
  db.exec("CREATE TRIGGER stop BEFORE UPDATE ON head BEGIN SELECT RAISE(ABORT,'fallo de control'); END");
  db.close();
  await assert.rejects(s.tryOnce(request,at(3),()=>assert.fail()),/fallo de control/);
  assert.equal(s.checkpoint(),old);
  assert.deepEqual(balance(s.review(at(3))),[570,610,0]);
});

test('un control ausente o atrasado nunca se crea a partir de una copia',t=>{
  const {session:s,open,ref}=prepare(t);
  s.close();
  const db=new DatabaseSync(ref.file+'.head.sqlite');
  db.exec('UPDATE head SET seq=seq-1');
  db.close();
  assert.throws(()=>open(),{code:'head_mismatch'});
  unlinkSync(ref.file+'.head.sqlite');
  assert.throws(()=>open(),{code:'unavailable'});
  assert.equal(existsSync(ref.file+'.head.sqlite'),false);
});


test('sin referencia solo se consultan antecedentes. Una copia no habilita otra orden',async t=>{
  const {session:s,scope,request,dir,at}=prepare(t);
  await s.tryOnce(request,at(3),()=>{});
  const {copy,anchor}=s.exportCut();
  const out=join(dir,'history.sqlite');
  const brief=inspectCopy(scope,copy,at(90));
  assert.equal(brief.canWrite,false);
  assert.equal(brief.operations[0].evidenceNeeded,'identify_movement');
  assert.equal(brief.commitments[0].cargo.wine,330);
  for(const field of ['balances','fleet','view','tryOnce','reserve'])assert.ok(!(field in brief));
  assert.deepEqual(restoreForReview(out,scope,copy,at(90)),brief);
  assert.equal(readArchive(out,scope,at(90),anchor).view.attempts,1);
  assert.equal(existsSync(out+'.head.sqlite'),false);
  assert.throws(()=>restoreForReview(out,scope,copy,at(90),anchor),{code:'EEXIST'});
  assert.throws(()=>createOffline(out,scope,scenario().rules),{code:'EEXIST'});
});

test('descarta copia truncada, identidad ajena, formato incorrecto y justificante modificado',async t=>{
  const {session:s,open,scope,dir,request,at,ref}=prepare(t);
  await s.tryOnce(request,at(3),()=>{});
  const {copy,anchor}=s.exportCut();
  const out=join(dir,'invalid.sqlite');
  const restore=(c,identity=scope,mark=anchor)=>restoreForReview(out,identity,c,at(90),mark);
  for(const change of [{scenarioId:'elsewhere'},{worldId:'elsewhere'},{accountId:'elsewhere'}]) {
    const other={...scope,...change};
    assert.throws(()=>restore(copy,other));
    assert.throws(()=>openOffline(ref,other));
  }
  assert.throws(()=>restore(copy.slice(0,-2)));
  assert.throws(()=>restore(copy,scope,{...anchor,seq:anchor.seq-1}),{code:'unconfirmed'});
  const data=JSON.parse(copy);
  assert.throws(()=>restore(JSON.stringify({...data,model:'copy.transport.v1'})),/incompatible/);
  assert.throws(()=>open(JSON.stringify({...data,checksum:'x'})),/Huella/);
  data.entries.at(-1).result.receipt.cargo.wine++;
  assert.throws(()=>restore(JSON.stringify(data)),/irreproducible/);
  assert.equal(existsSync(out),false);
  assert.equal(s.checkpoint(),copy);
});

test('otra historia del mismo largo y con el mismo saldo no es un prefijo del diario',t=>{
  const {session:s,scope,open,at}=prepare(t);
  const {copy,anchor}=s.exportCut();
  const data=JSON.parse(copy);
  // Cambia solo una etiqueta de turno del ensayo y calcula la huella de esa historia alternativa.
  data.entries[1].request.turnId='different';
  data.checksum=data.entries.reduce((hash,entry)=>digest(hash,JSON.stringify(entry)),
    digest(data.seed.model,JSON.stringify(data.seed)));
  const divergent=JSON.stringify(data);
  assert.notEqual(data.checksum,anchor.hash);
  assert.deepEqual(inspectCopy(scope,divergent,at(4)).commitments,s.review(at(4)).commitments);
  assert.throws(()=>open(divergent),{code:'diverged'});
});

test('un saldo reciente no renueva el espacio. Se revisa al reservar y justo antes del intento',async t=>{
  for(const when of [2,3]){
    const sample=scenario();
    sample.page.cities[1].field_times['capacity.wine']=sample.at(when-1800);
    const {session:s,page,plan,request,reservation,at}=fixture(t,sample);
    s.capture(page);
    s.propose(plan);
    const result=s.reserve(reservation);
    if(when===2) {
      assert.equal(result.accepted,false);
      assert.equal(result.reason,'refresh_space');
      assert.equal(s.review(at(2)).commitments.length,0);
    } else {
      assert.ok(result.accepted);
      const rejected=await s.tryOnce(request,at(3),()=>assert.fail());
      assert.equal(rejected.reason,'refresh_space');
      assert.equal(s.review(at(3)).operations[0].next,'refresh_space');
    }
    const v=s.review(at(3));
    assert.ok(v.balances[1].fresh&&!v.balances[1].spaceFresh);
    assert.equal(v.attempts,0);
  }
});

test('una segunda captura en conflicto revierte incluso las filas válidas del mismo lote',t=>{
  const {session:s,page,at,file}=fixture(t);
  s.capture(page);
  const before=s.checkpoint(),bad=structuredClone(page);
  bad.captureId='next';
  bad.recordedAt=at(10);
  bad.cities[1].stocks.wine++;
  assert.throws(()=>s.capture(bad),/contradictoria/);
  assert.equal(s.checkpoint(),before);
  const db=new DatabaseSync(file,{readOnly:true});
  assert.equal(db.prepare('SELECT count(*) n FROM wine_readings').get().n,2);
  assert.equal(db.prepare('SELECT count(*) n FROM resource_fields').get().n,6);
  db.close();
  bad.cities[1].field_times['stocks.wine']=at(10);
  s.capture(bad);
  assert.equal(s.review(at(10)).balances[1].stock,161);
});

test('una búsqueda vacía sigue sin probar un rechazo. La evidencia se conserva una vez',async t=>{
  const {session:s,scope,request,open,at}=prepare(t);
  await s.tryOnce(request,at(3),()=>{});
  const fact={worldId:scope.worldId,accountId:scope.accountId,source:'movements',kind:'search',
    result:'not_found',observedAt:at(4),caseId:request.attemptId,evidenceId:'lookup'};
  const event={kind:'evidence',eventId:'lookup-event',recordedAt:at(10),fact};
  const receipt=s.recordEvidence(event);
  assert.deepEqual(s.recordEvidence({...event,recordedAt:at(15)}),receipt);
  const v=s.review(at(90));
  assert.equal(v.sequence,5);
  assert.equal(v.operations[0].status,'unknown');
  assert.equal(v.operations[0].assessment.finding,'no_match');
  assert.deepEqual(open().review(at(90)),v);
  assert.throws(()=>s.recordEvidence({...event,fact:{...fact,source:'fleet',kind:'attempt'}}));
});


test('una misma prueba reenviada por otro registro conserva su primer justificante',async t=>{
  const {session:s,open,request,at}=prepare(t);
  await s.tryOnce(request,at(3),()=>{});
  const fact={kind:'ships_free',source:'fleet',evidenceId:'fleet-1',
    caseId:request.attemptId,observedAt:at(95)};
  const event={kind:'evidence',eventId:'first',recordedAt:at(100),fact};
  const receipt=s.recordEvidence(event);
  const before=s.exportCut();
  s.close();
  const again=open(),other={...event,eventId:'next',recordedAt:at(110)};
  assert.deepEqual(again.recordEvidence(other),receipt);
  for(const invalid of [{...other,eventId:request.eventId},{...other,eventId:''},
    {...other,recordedAt:at(10)},{...other,extra:true},{...other,kind:'attempt'},
    {...other,fact:{...fact,observedAt:at(99)}}])assert.throws(()=>again.recordEvidence(invalid));
  assert.deepEqual(again.exportCut(),before);
  assert.equal(again.review(at(111)).fleet.reservedShips,0);
});

test('la proyección debe coincidir antes de confirmar y de llamar al simulador',async t=>{
  const {session:s,request,at,file}=prepare(t);
  const old=s.checkpoint();
  const db=new DatabaseSync(file);
  db.exec('CREATE TRIGGER omit AFTER INSERT ON shipment_evidence BEGIN DELETE FROM shipment_evidence; END');
  db.close();
  let calls=0;
  await assert.rejects(s.tryOnce(request,at(3),()=>calls++),/Proyección/);
  assert.equal(calls,0);
  assert.equal(s.checkpoint(),old);
});

test('la base activa no puede usarse como archivo histórico ni cambiar de escenario',t=>{
  const {session:s,scope,at,page,file}=prepare(t);
  assert.throws(()=>readArchive(file,scope,at(4),s.position()),/Tipo de base/);
  const old=s.checkpoint();
  assert.throws(()=>s.capture({...page,captureId:'foreign',recordedAt:at(5),scenarioId:'elsewhere'}),/escenario/);
  assert.equal(s.checkpoint(),old);
});

test('el resultado de la simulación no permite gastar un saldo caducado al segundo exacto',t=>{
  const sample=scenario();
  sample.page.cities[0].field_times['stocks.wine']=sample.at(-1798);
  const {session:s,page,simulation,plan,reservation,at}=fixture(t,sample);
  s.capture(page);
  assert.equal(s.simulate(simulation).status,'scenario');
  s.propose(plan);
  assert.equal(s.reserve(reservation).reason,'refresh_stock');
  assert.equal(s.review(at(2)).commitments.length,0);
});
