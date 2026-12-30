// H3.4 · Ejemplo sintético con varios materiales. No permite ejecutar envíos externos.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {scenario} from './offline-case.mjs';
import {createOffline,openOffline,restoreForReview} from '../src/offline-session.mjs';
import {evidenceTrial} from '../src/offline-evidence.mjs';
import {sampleEvidence} from './offline-evidence.mjs';

export const examples=[
  {id:'east',from:'A',to:'B',resource:'marble',units:320,ships:1,drop:317,cited:true},
  {id:'west',from:'C',to:'D',resource:'sulfur',units:820,ships:2,drop:822,cited:true}
];

export async function recoverTrips({trips=examples,perShip=500,turnId='demo',scenarioId='materials'}={}) {
  const {scope,rules,at}=scenario({scenarioId});
  const materials=[...new Set(trips.map(t=>t.resource))];
  rules.resources=materials;
  const ids=[...new Set(trips.flatMap(t=>[t.from,t.to]))];
  const values=n=>Object.fromEntries(materials.map(r=>[r,n]));
  const page={...scope,captureId:'before',source:'fixture',recordedAt:at(0),
    fleet:{purchasedShips:trips.reduce((n,t)=>n+t.ships,0),bonusShips:0,busyShips:0,
      perShip,observedAt:at(0)},
    cities:ids.map(id=>({id,stocks:values(5000),capacity:values(10000),production_per_hour:values(0),
      ...(materials.includes('wine')?{wine_consumption_per_hour:0}:{}),
      field_times:{...Object.fromEntries(materials.flatMap(r=>
        ['stocks','capacity','production_per_hour'].map(k=>[k+'.'+r,at(0)]))),
        ...(materials.includes('wine')?{wine_consumption_per_hour:at(0)}:{})}}))};
  const dir=mkdtempSync(join(tmpdir(),'materials-'));
  let s;
  try {
    const ref=createOffline(join(dir,'live.sqlite'),scope,rules);
    s=openOffline(ref,scope);
    s.capture(page);
    const calls=[],started=[];
    const simulate=r=>calls.push(r.request.operationId);
    for(const [i,t] of trips.entries()) {
      const time=1+i*3;
      const v=s.review(at(time)).version;
      const x=scenario({turnId,units:t.units,ships:t.ships,originId:t.from,destinationId:t.to});
      const ids={operationId:t.id,proposalId:'plan-'+t.id};
      const intent={...x.plan.intent,lines:[{...x.plan.intent.lines[0],needId:'need-'+t.id,resource:t.resource}]};
      const plan={...x.plan,...ids,intent,eventId:'p-'+t.id,recordedAt:at(time),stateVersion:String(v)};
      s.propose(plan);
      const reservationId='hold-'+t.id;
      const held=s.reserve({...x.reservation,...ids,eventId:'r-'+t.id,reservationId,recordedAt:at(time+1)});
      assert.ok(held.accepted,held.reason);
      const request={...x.request,...ids,intent,reservationId,eventId:'a-'+t.id,attemptId:'try-'+t.id,
        expectedVersion:held.version};
      assert.equal((await s.tryOnce(request,at(time+2),simulate)).outcome,'started');
      started.push({plan,request});
    }
    const after=structuredClone(page);
    after.captureId='after';
    after.recordedAt=after.fleet.observedAt=at(20);
    for(const city of after.cities)for(const k of Object.keys(city.field_times))city.field_times[k]=at(20);
    for(const t of trips)if(t.drop!==undefined)after.cities.find(c=>c.id===t.from).stocks[t.resource]-=t.drop;
    s.capture(after);
    for(const t of trips) {
      const fact=t.cited?{kind:'reference',source:'movements',movementId:'ref-'+t.id}:
        {kind:'search',source:'movements',caseId:'try-'+t.id,result:'not_found',
          worldId:scope.worldId,accountId:scope.accountId};
      s.recordEvidence({kind:'evidence',eventId:'obs-'+t.id,recordedAt:at(21),
        fact:{...fact,evidenceId:'fact-'+t.id,observedAt:at(20)}});
    }
    const baseAt=at(90),view=s.review(baseAt),cut=s.exportCut();
    s.close();
    s=openOffline(ref,scope);
    assert.deepEqual(s.review(baseAt),view);
    for(const {plan,request} of started) {
      assert.equal((await s.tryOnce(request,baseAt,simulate)).outcome,'replay');
      assert.equal((await s.tryOnce({...request,attemptId:request.attemptId+'-new'},baseAt,simulate)).reason,
        'already_attempted');
      assert.throws(()=>s.propose({...plan,eventId:plan.eventId+'-new',operationId:plan.operationId+'-new',
        proposalId:plan.proposalId+'-new',turnId:'later',recordedAt:baseAt,expiresAt:at(180),
        stateVersion:String(view.version)}),/Tramo/);
    }
    assert.deepEqual(calls,trips.map(t=>t.id));
    assert.deepEqual(s.exportCut(),cut);
    const archive=restoreForReview(join(dir,'archive.sqlite'),scope,cut.copy,baseAt,cut.anchor);
    assert.equal(archive.canWrite,false);
    assert.deepEqual(archive.view,view);
    return {parent:{...cut,scope,baseAt},view,calls};
  } finally {s?.close();rmSync(dir,{recursive:true,force:true,maxRetries:3});}
}

export function completeOne({view,parent},id,trialId='one-trip') {
  const {at}=scenario();
  const op=view.operations.find(x=>x.operationId===id);
  const proof=sampleEvidence(op,at);
  const events=[proof.link,proof.departure,proof.receipt].map(e=>({...e,
    fact:{...e.fact,movementId:'ref-'+id}}));
  const result=evidenceTrial(parent,trialId,at(160),events);
  const repeated=evidenceTrial(parent,trialId,at(160),events,result.checkpoint);
  assert.deepEqual(repeated.view,result.view);
  assert.deepEqual(repeated.checkpoint,result.checkpoint);
  return result;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const original=await recoverTrips();
  const resolved=completeOne(original,'east');
  console.table(resolved.view.operations.map(o=>({turno:o.turnId,viaje:o.operationId,
    estado:o.status,cargaProtegida:o.protectCargo,barcosProtegidos:o.protectShips})));
}
