// Dos procesos con la misma versión. Solo se comunican mediante el diario y
// una barrera de arranque. Los datos del ejemplo son ficticios.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {scenario} from './offline-case.mjs';
import {createOffline,openOffline,restoreForReview} from '../src/offline-session.mjs';

const script=fileURLToPath(import.meta.url);
export function setup(dir,{stock=600,loads=[420,350],priorities=[50,90],kinds=['tavern','tavern'],
  version=1,mode='peace',ships=2,expires=[60,60],initial=0,resource='wine'}={}) {
  const {scope,rules,page,at}=scenario({stock,ships,initial,capacity:Math.max(stock,1200)});
  rules.mode=mode;
  if(resource!=='wine') {
    rules.resources=[resource];
    for(const city of page.cities) {
      delete city.wine_consumption_per_hour;
      city.field_times={};
      for(const field of ['stocks','capacity','production_per_hour']) {
        city[field]={[resource]:city[field].wine};
        city.field_times[field+'.'+resource]=at(0);
      }
    }
  }
  const ref=createOffline(join(dir,'live.sqlite'),scope,rules);
  const s=openOffline(ref,scope);
  try {
    for(let i=1;i<=version;i++){
      const now=at(i-version);
      const capture=structuredClone(page);
      capture.captureId='reading-'+i;
      capture.recordedAt=capture.fleet.observedAt=now;
      for(const row of capture.cities)for(const path of Object.keys(row.field_times))row.field_times[path]=now;
      s.capture(capture);
    }
    const ids=['A','B'];
    const requests=ids.map((operationId,i)=>{
      const proposalId='plan-'+operationId;
      const {plan,reservation}=scenario({units:loads[i],ships:Math.ceil(loads[i]/500)});
      plan.intent.lines[0].needId='need-'+operationId;
      plan.intent.lines[0].resource=resource;
      s.propose({...plan,eventId:'p-'+operationId,operationId,proposalId,stateVersion:String(version),
        expiresAt:at(expires[i]),ranks:[{kind:kinds[i],basePriority:priorities[i]}]});
      return {...reservation,eventId:'r-'+operationId,operationId,proposalId,
        reservationId:'reservation-'+operationId,roundId:'one'};
    });
    s.beginRound({roundId:'one',operationIds:ids,expectedVersion:version,recordedAt:at(1)});
    return {ref,scope,requests,at,page};
  } finally {s.close();}
}

function worker() {
  process.once('message',({ref,scope,request})=>{
    const s=openOffline(ref,scope);
    process.once('message',()=>{
      let synchronized=false,result;
      try {
        try {result=s.reserve(request);}
        catch(error) {
          if(error.code!=='stale_session')throw error;
          s.synchronize(request.recordedAt);
          synchronized=true;
          result=s.reserve(request);
        }
      } finally {s.close();}
      process.send({result,synchronized},()=>process.disconnect());
    });
    process.send({ready:true,position:s.position()});
  });
}

function message(child) {
  return new Promise((resolve,reject)=>{
    const stop=()=>{clearTimeout(timer);child.off('exit',ended);child.off('message',received);};
    const ended=code=>{stop();reject(Error('Proceso terminado antes de responder · '+code));};
    const received=value=>{stop();resolve(value);};
    const timer=setTimeout(()=>{stop();reject(Error('Falta respuesta del proceso'));},15000);
    child.once('exit',ended);
    child.once('message',received);
  });
}

export async function compete({ref,scope,requests},first=null) {
  const children=requests.map(()=>fork(script,['worker'],{execArgv:[],stdio:['ignore','ignore','inherit','ipc']}));
  const exits=children.map(c=>once(c,'exit'));
  try {
    const ready=await Promise.all(children.map((child,i)=>{
      const wait=message(child);
      child.send({ref,scope,request:requests[i]});
      return wait;
    }));
    assert.ok(ready.every(x=>x.ready));
    assert.deepEqual(ready[0].position,ready[1].position);
    const start=i=>{
      const wait=message(children[i]);
      children[i].send('go');
      return wait;
    };
    const results=[];
    if(first===null)results.push(...await Promise.all([start(0),start(1)]));
    else {
      assert.ok(first===0||first===1);
      results[first]=await start(first);
      results[1-first]=await start(1-first);
    }
    for(const exit of await Promise.all(exits))assert.equal(exit[0],0);
    return results;
  } finally {
    for(const c of children)if(c.exitCode===null&&c.signalCode===null)c.kill();
    await Promise.allSettled(exits);
  }
}

export async function exercise(options={},first=null) {
  const dir=mkdtempSync(join(tmpdir(),'priority-'));
  try {
    const job=setup(dir,options);
    const responses=await compete(job,first);
    const {scope,ref,requests,at}=job;
    const s=openOffline(ref,scope);
    try {
      const initial=s.exportCut();
      const results=requests.map(r=>s.reservationStatus(r.reservationId));
      for(const [i,request] of requests.entries())assert.deepEqual(s.reserve(request),results[i]);
      assert.deepEqual(s.exportCut(),initial);
      const view=s.review(at(3));
      const archive=restoreForReview(join(dir,'archive.sqlite'),scope,initial.copy,at(3),initial.anchor);
      assert.deepEqual(archive.view,view);
      assert.equal(archive.canWrite,false);
      return {results,view,responses};
    } finally {s.close();}
  } finally {rmSync(dir,{recursive:true,force:true,maxRetries:3});}
}

if(process.argv[1]&&resolve(process.argv[1])===script) {
  if(process.argv[2]==='worker')worker();
  else {
    const {view}=await exercise();
    console.table(view.operations.map(o=>({solicitud:o.operationId,prioridad:o.priority,
      carga:o.cargo.wine,estado:o.status,retenido:o.reservation?.cargo.wine??0})));
    console.log('Disponible en origen',view.balances[0].available);
  }
}
