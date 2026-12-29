// H2.6 · Registro local y dos oleadas de procesos. Todo el caso es ficticio.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createSessionJournal,openTransportSession} from '../src/attempt-journal.mjs';
import {reservationBook} from '../src/reservations.mjs';
import {shipCapacity} from '../src/merchant-fleet.mjs';
import {account,reading,route,transport} from './attempt-case.mjs';

const at=seconds=>new Date(Date.parse('2026-03-01T08:04:00Z')+seconds*1000)
  .toISOString().replace('.000Z','Z');
const never=()=>assert.fail('Llamada inesperada al simulador');

async function race(dir,workers,input,expectedSequence) {
  const bundle=join(dir,input.command?'attempt.json':'receipt.json');
  writeFileSync(bundle,JSON.stringify(input),{flag:'wx',mode:0o600});
  const children=[],ready=new Set(),counts={};
  try {
    const results=Array.from({length:workers},()=>new Promise((resolve,reject)=>{
      const child=fork(new URL('./limit-worker.mjs',import.meta.url),[bundle,join(dir,'calls')],
        {timeout:60000,execArgv:[]});
      children.push(child);
      let result;
      child.once('error',reject);
      child.on('message',message=>{
        if(message.ready!==undefined) {
          if(message.ready!==expectedSequence)return reject(Error('Corte de partida distinto'));
          ready.add(child);
          if(ready.size===workers)for(const peer of children)peer.send('go');
        } else result=message.counts;
      });
      child.once('exit',(code,signal)=>code===0&&result?resolve(result):
        reject(Error('Proceso interrumpido '+(signal??code))));
    }));
    for(const result of await Promise.all(results))
      for(const [key,n] of Object.entries(result))counts[key]=(counts[key]??0)+n;
    return Object.fromEntries(Object.entries(counts).sort());
  } finally {
    for(const child of children)if(child.exitCode===null&&!child.signalCode)child.kill();
  }
}

function createCase(dir,resource,units,level) {
  const capacity=shipCapacity(level),rest=180;
  assert.ok(Number.isSafeInteger(units)&&units>capacity&&units<=2*capacity&&units+rest<4000);
  const s=reading();
  s.recordedAt=at(-80);
  s.fleet={observedAt:s.recordedAt,purchasedShips:2,bonusShips:1,bonusUntil:at(0),busyShips:0,upgradeLevel:level};
  s.balances=s.balances.map((b,i)=>({...b,observedAt:s.recordedAt,resource,stock:i?0:4000,capacity:5000}));
  // Dos tramos contiguos de la misma necesidad. Solo el primero recibirá pruebas.
  const part=(id,offset,n,version,time,expires)=>{
    const x=transport(id,version);
    x.proposal.recordedAt=at(time);
    x.proposal.expiresAt=at(expires);
    x.reservation.recordedAt=at(time+1);
    x.command.intent.ships=Math.ceil(n/capacity);
    x.command.intent.lines=[{needId:'project',offset,resource,units:n,total:units+rest}];
    return x;
  };
  const first=part('first',0,units,7,-70,90);
  const second=part('second',units,rest,8,-50,240);
  const b=reservationBook(account,s);
  b.record(first.proposal);
  assert.ok(b.reserveBatch([first.reservation])[0].accepted);
  const ref=createSessionJournal(join(dir,'journal.sqlite'),account,b.snapshot());
  const j=openTransportSession(ref,account);
  try {
    const copy=j.checkpoint();
    j.record(second.proposal);
    assert.ok(j.reserveBatch([second.reservation])[0].accepted);
    const v=j.review(at(-2));
    first.command.expectedVersion=v.version;
    assert.deepEqual([v.fleet.reservedShips,v.fleet.deficit,v.attempts],[3,0,0]);
    return {ref,copy,s,first:first.command,second:second.command,rest,sequence:v.sequence};
  } finally {j.close();}
}

function proof(kind,source,details,time,observed=time) {
  return {kind:'evidence',eventId:'event-'+kind+'-'+source,recordedAt:at(time),
    fact:{kind,source,evidenceId:'ref-'+kind+'-'+source,observedAt:at(observed),...details}};
}

export async function runLimits({workers=2,rounds=2,offset=-1,resource='wood',units=900,level=2}={}) {
  assert.ok(Number.isInteger(workers)&&workers>=2&&workers<=8);
  assert.ok(Number.isInteger(rounds)&&rounds>=1&&rounds<=125);
  assert.ok([-1,0,1].includes(offset));
  const dir=mkdtempSync(join(tmpdir(),'limits-')),trace=join(dir,'calls');
  const calls=()=>existsSync(trace)?readFileSync(trace,'utf8').trim().split('\n'):[];
  let j;
  try {
    const {ref,copy,s,first,second,rest,sequence}=createCase(dir,resource,units,level);
    const base={ref,account,rounds};
    const orders=await race(dir,workers,{...base,copy,command:first,at:at(offset)},sequence);
    const total=workers*rounds;
    const result={workers,rounds,offset,staleStarts:workers,orders};
    j=openTransportSession(ref,account);
    const lost=j.review(at(Math.max(0,offset)));
    assert.deepEqual([lost.fleet.total,lost.fleet.reservedShips,lost.fleet.deficit,lost.fleet.availableShips],
      [2,3,1,0]);
    if(offset>=0) {
      assert.deepEqual(orders,{fleet_short:total});
      assert.deepEqual([calls().length,lost.attempts,lost.deliveries,lost.sequence],[0,0,0,sequence]);
      return {...result,calls:0,attempts:0,deliveries:0};
    }
    assert.deepEqual(orders,{started:1,stale_session:workers-1,...(rounds>1?{replay:total-workers}:{})});
    assert.deepEqual(calls(),[first.attemptId]);
    assert.deepEqual(lost.operations.map(o=>o.status),['unknown','reserved']);
    assert.equal(lost.operations[0].attemptReceipt.perShip,shipCapacity(level));
    assert.deepEqual([lost.attempts,lost.deliveries,lost.sequence],[1,0,sequence+1]);

    const caseId=first.attemptId,movementId='move';
    j.record(proof('search','movements',{...account,caseId,result:'not_found'},1));
    // Se vuelve a importar la cabecera observada antes de caducar el bonus.
    // Una lectura parcial no puede devolver el tercer barco a la flota.
    j.refresh({...s,version:j.review(at(2)).version+1,recordedAt:at(2),
      fleet:{observedAt:s.fleet.observedAt,total:3,free:3,upgradeLevel:level}});
    const deficit=j.review(at(2));
    assert.equal(deficit.fleet.total,2);
    const held=await j.tryOnce({...second,expectedVersion:deficit.version},at(2),never);
    assert.equal(held.reason,'fleet_short');
    j.record(proof('link','review',{caseId,movementId,basis:'Cotejo de ensayo'},3));
    const waiting=j.review(at(149));
    assert.deepEqual([waiting.attempts,waiting.deliveries,waiting.balances[0].reserved,
      waiting.balances[1].inbound,waiting.fleet.deficit],[1,0,units+rest,units+rest,1]);
    const manifest={...route,movementId,cargo:{[resource]:units}};
    const receipt=proof('receipt','cities',manifest,150,20);
    const receipts=await race(dir,workers,{...base,copy:j.checkpoint(),receipt,at:at(150)},waiting.sequence);
    assert.deepEqual(receipts,{inserted:1,stale_session:workers-1,...(rounds>1?{duplicate:total-workers}:{})});
    assert.equal(j.review(at(150)).recovery.status,'stale');
    const arrival=j.synchronize(at(150));
    assert.equal(arrival.sequence,waiting.sequence+1);
    assert.deepEqual([arrival.deliveries,arrival.fleet.total,arrival.fleet.availableShips,
      arrival.fleet.reservedShips,arrival.balances[0].debited,arrival.balances[0].reserved,
      arrival.balances[1].inbound],[1,2,1,1,units,rest,units+rest]);
    assert.deepEqual(arrival.operations.map(o=>o.status),['delivered','reserved']);
    assert.equal(arrival.operations[1].revalidate,null);
    // Una segunda fuente confirma el mismo movimiento. La versión antigua
    // del otro tramo no habilita el siguiente transporte.
    j.record(proof('receipt','port',manifest,151,21));
    assert.equal((await j.tryOnce(second,at(151),never)).reason,'version_conflict');
    j.refresh({...s,recordedAt:at(152),version:j.review(at(152)).version+1,
      fleet:{observedAt:at(152),total:2,free:2,upgradeLevel:level},
      balances:s.balances.map((b,i)=>({...b,observedAt:at(152),stock:i?units:4000-units}))});
    const settled=j.review(at(152));
    // El puerto comunica el débito después de haber actualizado los saldos.
    j.record(proof('debit','port',manifest,153));
    const v=j.review(at(153)),[origin,destination]=v.balances;
    assert.deepEqual(v.balances,settled.balances);
    assert.ok(v.operations[0].debitConfirmed);
    assert.deepEqual([origin.debited,origin.available,destination.inbound,destination.space],
      [0,4000-units-rest,rest,5000-units-rest]);
    assert.deepEqual(v.commitments,[{operationId:second.operationId,ships:1,
      cargo:{[resource]:rest},space:{[resource]:rest}}]);
    assert.deepEqual([v.attempts,v.deliveries,v.operations[1].revalidate],[1,1,null]);
    j.close();
    j=openTransportSession(ref,account,copy);
    assert.equal((await j.tryOnce(first,at(153),never)).reason,'stale_session');
    assert.deepEqual(j.synchronize(at(153)),v);
    assert.equal((await j.tryOnce(first,at(153),never)).outcome,'replay');
    assert.deepEqual(calls(),[first.attemptId]);
    return {...result,calls:calls().length,attempts:v.attempts,whileWaiting:held.reason,
      receipts,deliveries:v.deliveries,remaining:rest,shipsAvailable:v.fleet.availableShips};
  } finally {j?.close();rmSync(dir,{recursive:true,force:true});}
}

if(import.meta.main) {
  const load=process.argv.includes('--stress')?{workers:8,rounds:125}:{};
  const cases=[];
  for(const offset of [-1,0,1])cases.push(await runLimits({...load,offset}));
  console.log(JSON.stringify(cases,null,2));
}
