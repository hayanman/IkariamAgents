// Ejecutar con Node 24. Solo el proceso hijo de prueba termina a la fuerza.
import assert from 'node:assert/strict';
import {assertInterrupted,interruptHere} from './interrupt.mjs';
import {appendFileSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {scenario} from './offline-case.mjs';
import {createOffline,openOffline,restoreForReview} from '../src/offline-session.mjs';

const script=fileURLToPath(import.meta.url);
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const save=(file,value)=>writeFileSync(file,JSON.stringify(value),{flag:'wx',mode:0o600});
const budget=v=>[v.balances[0].available,v.balances[1].space,v.fleet.availableShips];
const call=receipt=>appendFileSync('calls',receipt.request.attemptId+'\n');

async function interrupt(example) {
  const {scope,rules,page,at,simulation,plan,reservation,request}=example;
  const ref=createOffline('live.sqlite',scope,rules);
  save('host.json',ref);
  const session=openOffline(ref,scope);
  session.capture(page);
  const initial=session.review(at(1));
  const result=session.simulate(simulation);
  assert.equal(result.status,'scenario');
  assert.deepEqual(session.simulate(simulation),result);
  assert.deepEqual(session.review(at(1)),initial);
  session.propose(plan);
  assert.deepEqual(budget(session.review(at(1))),budget(initial));
  assert.equal(session.reserve(reservation).accepted,true);
  const reserved=session.review(at(2));
  await session.tryOnce(request,at(3),call);
  save('before.json',{initial:budget(initial),simulation:result,reserved:budget(reserved),
    attempted:session.review(at(3)),cut:session.review(at(90))});
  interruptHere('interrupt');
}

async function resume({scope,at,plan,request}) {
  const session=openOffline(read('host.json'),scope);
  try {
    const cut=session.review(at(90));
    const again=await session.tryOnce(request,at(90),call);
    assert.equal(again.outcome,'replay');
    assert.deepEqual(again.receipt,cut.operations[0].attemptReceipt);
    const other=await session.tryOnce({...request,attemptId:'new-key'},at(90),call);
    assert.equal(other.reason,'already_attempted');
    assert.throws(()=>session.propose({...plan,eventId:'p2',operationId:'op-2',proposalId:'plan-2',
      turnId:'later',stateVersion:String(cut.version),recordedAt:at(90),expiresAt:at(180)}),/Tramo/);
    assert.deepEqual(session.review(at(90)),cut);
    return {cut,...session.exportCut()};
  } finally {session.close();}
}

function child(dir,mode,input) {
  const proc=spawnSync(process.execPath,[script,mode],{cwd:dir,input:JSON.stringify(input),
    encoding:'utf8',timeout:20000});
  if(proc.error)throw proc.error;
  if(mode==='interrupt') {
    assertInterrupted(proc,'interrupt');
    return read(join(dir,'before.json'));
  }
  assert.equal(proc.status,0,proc.stderr);
  return JSON.parse(proc.stdout);
}

// Dos procesos reconstruyen solo con la copia y el punto de control, nunca
// con la base original. La carpeta de cada uno empieza completamente vacía.
export function exercise(options={}) {
  const dir=mkdtempSync(join(tmpdir(),'offline-example-'));
  try {
    const before=child(dir,'interrupt',options);
    const {cut,copy,anchor}=child(dir,'resume',options);
    assert.deepEqual(cut,before.cut);
    const {scope,at}=scenario(options);
    const restorations=[];
    for(const name of ['one','two']) {
      const out=join(dir,name);
      mkdirSync(out);
      const restored=child(out,'restore',{scope,at:at(90),copy,anchor});
      assert.equal(restored.canWrite,false);
      assert.deepEqual(restored.view,cut);
      restorations.push(budget(restored.view));
    }
    const calls=readFileSync(join(dir,'calls'),'utf8').trim().split('\n');
    assert.deepEqual(calls,[cut.operations[0].attemptId]);
    const report={initial:before.initial,simulation:before.simulation,reserved:before.reserved,
      attempted:budget(before.attempted),restart:budget(cut),restorations,
      status:cut.operations[0].status,next:cut.operations[0].next,attempts:cut.attempts,
      blockDuplicate:cut.operations[0].blockDuplicate,deliveries:cut.deliveries,
      calls:calls.length,repeatedCalls:calls.length-1,bytes:Buffer.byteLength(copy)};
    return {report,copy,anchor,cut};
  } finally {rmSync(dir,{recursive:true,force:true});}
}

if(process.argv[1]&&resolve(process.argv[1])===script) {
  const mode=process.argv[2];
  if(!mode)console.log(JSON.stringify(exercise().report,null,2));
  else {
    const data=read(0);
    if(mode==='interrupt')await interrupt(scenario(data));
    else if(mode==='resume')console.log(JSON.stringify(await resume(scenario(data))));
    else if(mode==='restore')console.log(JSON.stringify(
      restoreForReview('archive.sqlite',data.scope,data.copy,data.at,data.anchor)));
    else throw new Error('Modo de ensayo desconocido');
  }
}
