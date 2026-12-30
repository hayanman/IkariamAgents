import test from 'node:test';
import {assertInterrupted} from '../examples/interrupt.mjs';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {existsSync,mkdtempSync,readFileSync,renameSync,rmSync,truncateSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {fork,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createSessionJournal,openTransportSession,openAttemptJournal} from '../src/attempt-journal.mjs';
import {inspectSessionCopy,recoverPublishedSession} from '../src/session-recovery.mjs';
import {account,at,prepared,route,reading,transport} from '../examples/attempt-case.mjs';

const worker=fileURLToPath(new URL('./session-worker.mjs',import.meta.url));
const {command,snapshot}=prepared();
const never=()=>assert.fail('El intento no se puede repetir');
const add=(id,minute=2)=>transport(id,8,minute).proposal;
const lookup={kind:'evidence',eventId:'search',recordedAt:at(3),fact:{...account,
  kind:'search',evidenceId:'lookup',source:'movements',result:'not_found',
  caseId:command.attemptId,observedAt:at(3)}};

function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'session-'));
  const file=join(dir,'journal.sqlite'),head=file+'.head.sqlite';
  const ref=createSessionJournal(file,account,snapshot);
  const sessions=[];
  t.after(()=>{
    for(const j of sessions)j.close();
    rmSync(dir,{recursive:true,force:true});
  });
  const open=copy=>{
    const j=openTransportSession(ref,account,copy);
    sessions.push(j);
    return j;
  };
  const b=openTransportSession(ref,account),checkpoint=b.checkpoint();
  b.close();
  const bundle=join(dir,'input.json'),trace=join(dir,'trace');
  writeFileSync(bundle,JSON.stringify({ref,checkpoint}));
  const close=j=>{j.close();sessions.splice(sessions.indexOf(j),1);};
  return {file,head,ref,open,close,checkpoint,bundle,trace};
}

test('Una copia con la reserva todavía vigente no da permiso para un segundo intento',async t=>{
  const {open,checkpoint}=setup(t);
  const original=open();
  let calls=0;
  await original.tryOnce(command,at(2),()=>calls++);
  original.record(lookup);
  const old=inspectSessionCopy(checkpoint,account,at(4));
  assert.deepEqual([old.status,old.canWrite,old.attempts,old.operations[0].status],
    ['historical',false,0,'reserved']);
  assert.ok(!('next' in old.operations[0])&&!('fleet' in old));
  const recovered=open(checkpoint),v=recovered.review(at(4));
  assert.deepEqual(v.recovery,{status:'stale',canWrite:false,sessionSequence:0,currentSequence:2,missingEntries:2});
  assert.equal(v.operations[0].next,'synchronize');
  assert.equal((await recovered.tryOnce(command,at(4),never)).reason,'stale_session');
  assert.throws(()=>recovered.checkpoint(),{code:'stale_session'});
  assert.equal(recovered.review(at(4)).recovery.canWrite,false);
  const fresh=recovered.synchronize(at(4)),[op]=fresh.operations;
  assert.deepEqual(fresh,original.review(at(4)));
  assert.deepEqual([op.status,op.next,op.assessment.finding],['unknown','identify_movement','no_match']);
  assert.deepEqual([fresh.balances[0].reserved,fresh.balances[1].inbound,fresh.fleet.reservedShips],[320,320,1]);
  const decision=await recovered.tryOnce(command,at(4),never);
  assert.equal(decision.outcome,'replay');
  assert.deepEqual(decision.receipt,op.attemptReceipt);
  assert.equal((await recovered.tryOnce({...command,attemptId:'new'},at(4),never)).reason,'already_attempted');
  assert.equal(calls,1);
  assert.deepEqual(open(recovered.checkpoint()).review(at(4)),fresh);
});

test('Incluso un avance sin cambio de versión de saldos bloquea todas las escrituras antiguas',async t=>{
  const {open}=setup(t),a=open(),b=open();
  assert.equal(b.review(at(2)).operations[0].next,'first_attempt');
  a.record(add('another'));
  assert.equal(a.review(at(2)).version,command.expectedVersion);
  for(const action of [()=>b.record(add('blocked')),()=>b.refresh(reading()),
    ()=>b.reserveBatch([transport('another').reservation])])assert.throws(action,{code:'stale_session'});
  assert.equal((await b.tryOnce(command,at(2),never)).reason,'stale_session');
  assert.equal(a.review(at(2)).sequence,1);
  assert.throws(()=>b.synchronize(at(1)),/Corte/);
  assert.equal(b.review(at(2)).recovery.status,'stale');
  b.synchronize(at(2));
  assert.equal((await b.tryOnce(command,at(2),()=>{})).outcome,'started');
  assert.equal(a.review(at(3)).recovery.status,'stale');
});

test('Releer, exportar y sincronizar no rejuvenecen lecturas ni prolongan la reserva',async t=>{
  const {open,checkpoint}=setup(t);
  const a=open(checkpoint);
  const v=a.synchronize(at(20));
  assert.equal(v.operations[0].status,'expired');
  assert.equal(v.fleet.fresh,false);
  assert.ok(v.balances.every(b=>!b.fresh));
  assert.equal((await a.tryOnce(command,at(20),never)).reason,'inactive');
  assert.equal(a.checkpoint(),checkpoint);
});

test('El registro de una misma prueba es idempotente y se conserva la evidencia posterior',async t=>{
  const {open}=setup(t),a=open();
  await a.tryOnce(command,at(2),()=>{});
  a.record(lookup);
  const copy=a.checkpoint(),before=open(copy);
  assert.equal(a.record(lookup).inserted,false);
  assert.equal(before.review(at(4)).recovery.canWrite,true);
  const movementId='move-1';
  a.record({kind:'evidence',eventId:'link',recordedAt:at(4),fact:{kind:'link',source:'review',
    movementId,caseId:command.attemptId,evidenceId:'ref-link',basis:'Cotejo local',observedAt:at(4)}});
  a.record({kind:'evidence',eventId:'receipt',recordedAt:at(5),fact:{kind:'receipt',source:'cities',
    movementId,evidenceId:'ref-receipt',...route,cargo:{wood:320},observedAt:at(5)}});
  const v=before.synchronize(at(6));
  assert.equal(v.deliveries,1);
  assert.equal(v.operations[0].next,'complete');
  assert.equal((await before.tryOnce(command,at(6),never)).status,'delivered');
  assert.deepEqual(open(before.checkpoint()).review(at(6)),v);
  assert.equal(inspectSessionCopy(copy,account,at(6)).deliveries,0);
});

test('Una copia truncada o alterada no sirve de punto de partida',async t=>{
  const {open}=setup(t),j=open();
  await j.tryOnce(command,at(2),()=>{});
  j.record(lookup);
  const copy=j.checkpoint();
  for(const text of [null,'','{}',copy.slice(0,-5),copy.replace('320','321'),copy.replace('540','541'),
    copy.replace('not_found','rejected'),copy.replace('"sequence":2','"sequence":3'),
    JSON.stringify({...JSON.parse(copy),entries:[]}),JSON.stringify({...JSON.parse(copy),extra:true})]) {
    assert.throws(()=>open(text),{code:'invalid_copy'});
    assert.throws(()=>inspectSessionCopy(text,account,at(4)),{code:'invalid_copy'});
  }
  assert.equal(j.checkpoint(),copy);
});

test('Comprueba mundo, cuenta e identidad del diario incluso con una reserva idéntica',t=>{
  const {open,ref,checkpoint,file}=setup(t);
  const other=setup(t);
  assert.throws(()=>open(other.checkpoint),{code:'foreign_journal'});
  assert.throws(()=>openTransportSession({...ref,journalId:other.ref.journalId},account),{code:'foreign_journal'});
  for(const scope of [{...account,worldId:'elsewhere'},{...account,accountId:'other'}]) {
    assert.throws(()=>openTransportSession(ref,scope,checkpoint),{code:'unbound'});
    assert.throws(()=>inspectSessionCopy(checkpoint,scope,at(2)),{code:'foreign_account'});
  }
  assert.throws(()=>openTransportSession(null,account,checkpoint),{code:'unbound'});
  assert.throws(()=>openAttemptJournal(file,account),/incompatible/);
  assert.throws(()=>createSessionJournal(file,account,snapshot));
  assert.ok(!checkpoint.includes(file));
});

test('Un historial más largo o distinto a igual o menor secuencia requiere revisión',t=>{
  const {ref,file,head,open}=setup(t);
  // Dos historias coherentes en ramas de ensayo. Ninguna escribe en la otra.
  const initial=[file,head].map(p=>readFileSync(p));
  const fork=openTransportSession(ref,account);
  fork.record(add('left'));
  const copy=fork.checkpoint();
  fork.close();
  [file,head].forEach((p,i)=>writeFileSync(p,initial[i]));
  assert.throws(()=>open(copy),{code:'ahead'});
  const right=open();
  right.record(add('right'));
  assert.equal(JSON.parse(copy).sequence,right.review(at(2)).sequence);
  assert.throws(()=>open(copy),{code:'diverged'});
  right.record(add('third'));
  assert.throws(()=>open(copy),{code:'diverged'});
  assert.equal(right.review(at(2)).sequence,2);
});

for(const name of ['file','head']) {
  test('Restauración parcial en el mismo archivo bloqueada · '+name,async t=>{
    const f=setup(t),before=readFileSync(f[name]);
    const j=openTransportSession(f.ref,account);
    await j.tryOnce(command,at(2),()=>{});
    j.close();
    writeFileSync(f[name],before);
    assert.throws(()=>f.open(f.checkpoint),{code:'head_mismatch'});
    assert.throws(()=>f.open(),{code:'head_mismatch'});
  });

  test('Un archivo ausente, sustituido o truncado impide recuperar · '+name,async t=>{
    const f=setup(t),path=f[name],saved=path+'.saved';
    const j=f.open();
    try {
      renameSync(path,saved);
      await assert.rejects(j.tryOnce(command,at(2),never),{code:'unavailable'});
    } catch(error) {
      // SQLite en Windows puede impedir la sustitución mientras esté abierto.
      if(process.platform!=='win32'||error.code!=='EBUSY'||error.syscall!=='rename')throw error;
      assert.ok(existsSync(path)&&!existsSync(saved));
      f.close(j);
      renameSync(path,saved);
    }
    assert.throws(()=>f.open(),{code:'unavailable'});
    assert.ok(!existsSync(path));
    writeFileSync(path,readFileSync(saved));
    assert.throws(()=>f.open(),{code:'unavailable'});
    const g=setup(t);
    truncateSync(g[name],200);
    assert.throws(()=>g.open(g.checkpoint));
    assert.equal(readFileSync(g[name]).length,200);
  });
}

test('Si no se confirma el control tampoco se confirma el intento',async t=>{
  const {head,open,checkpoint}=setup(t);
  const db=new DatabaseSync(head);
  db.exec('CREATE TRIGGER stop BEFORE UPDATE ON head BEGIN SELECT RAISE(IGNORE); END');
  try {
    const j=open();
    await assert.rejects(j.tryOnce(command,at(2),never),/confirmar la vigencia/);
    assert.equal(j.checkpoint(),checkpoint);
    db.exec('DROP TRIGGER stop');
    assert.equal((await j.tryOnce(command,at(2),()=>{})).outcome,'started');
    assert.equal(open().review(at(2)).attempts,1);
  } finally {db.close();}
});

for(const mode of ['before','after']) {
  test('Interrupción del proceso alrededor de la confirmación conjunta · '+mode,async t=>{
    const {open,checkpoint,bundle,trace}=setup(t);
    const child=spawnSync(process.execPath,[worker,bundle,trace,mode],{timeout:20000,encoding:'utf8'});
    assertInterrupted(child,mode);
    assert.ok(!existsSync(trace));
    const j=open(checkpoint),v=j.review(at(3));
    const after=mode==='after';
    assert.equal(v.recovery.status,after?'stale':'current');
    assert.equal(v.attempts,after?1:0);
    j.synchronize(at(3));
    let calls=0;
    assert.equal((await j.tryOnce(command,at(3),()=>calls++)).outcome,after?'replay':'started');
    assert.equal(calls,after?0:1);
    assert.equal(open().review(at(4)).attempts,1);
  });
}

test('Dos sesiones en procesos distintos con la misma copia solo pueden iniciar una vez',async t=>{
  const {bundle,trace,open}=setup(t);
  const children=[0,1].map(()=>fork(worker,[bundle,trace,'race'],{timeout:20000,execArgv:[]}));
  t.after(()=>children.forEach(child=>{if(child.exitCode==null)child.kill();}));
  const exits=children.map(c=>once(c,'exit'));
  const receive=async c=>(await once(c,'message'))[0];
  assert.deepEqual(await Promise.all(children.map(receive)),['ready','ready']);
  const outcomes=children.map(receive);
  for(const child of children)child.send('go');
  assert.deepEqual((await Promise.all(exits)).map(x=>x[0]),[0,0]);
  assert.deepEqual((await Promise.all(outcomes)).sort(),['stale_session','started']);
  assert.deepEqual(readFileSync(trace,'utf8').trim().split('\n'),[command.attemptId]);
  assert.equal(open().review(at(3)).attempts,1);
});

test('Otra conversación puede recuperar compromisos con una referencia externa de solo lectura',async t=>{
  const {open,checkpoint:previous}=setup(t);
  const j=open();
  await j.tryOnce(command,at(2),()=>{});
  j.record(lookup);
  const confirmed=j.checkpoint(),checksum=JSON.parse(confirmed).checksum;
  const report=recoverPublishedSession(account,at(5),{previous,confirmed,checksum});
  assert.equal(report.previousStatus,'stale');
  assert.equal(report.missingEntries,2);
  assert.equal(report.canWrite,false);
  assert.equal(report.operations[0].evidenceNeeded,'identify_movement');
  assert.deepEqual(report.commitments,[{operationId:command.operationId,ships:1,
    cargo:{wood:320},space:{wood:320}}]);
  assert.ok(!('tryOnce' in report)&&!('balances' in report));
  assert.equal(recoverPublishedSession(account,at(5),{previous:confirmed,confirmed,checksum}).missingEntries,0);
  assert.throws(()=>recoverPublishedSession(account,at(5),{previous,confirmed:previous,checksum}),{code:'unconfirmed'});
  assert.throws(()=>recoverPublishedSession(account,at(5),{previous,confirmed}),{code:'unconfirmed'});
});
