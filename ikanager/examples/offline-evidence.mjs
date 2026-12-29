// Dos futuros ficticios nacidos de un mismo corte de solo lectura.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {scenario} from './offline-case.mjs';
import {exercise} from './offline.mjs';
import {evidenceTrial} from '../src/offline-evidence.mjs';

export function sampleEvidence(op,at) {
  const {originId,destinationId}=op.intent;
  const caseId=op.attemptId,movementId='trip-demo';
  const route={originId,destinationId,cargo:op.cargo,movementId};
  function event(kind,source,observed,recorded,details) {
    return {kind:'evidence',eventId:'event-'+kind,recordedAt:at(recorded),
      fact:{kind,source,evidenceId:'proof-'+kind,observedAt:at(observed),...details}};
  }
  return {
    link:event('link','review',99,100,{caseId,movementId,basis:'Cotejo sintético del justificante'}),
    departure:event('departure','movements',10,101,{...route,at:at(8)}),
    receipt:event('receipt','cities',125,150,{...route,at:at(123)}),
    free:event('ships_free','fleet',99,100,{caseId})
  };
}

export function demo() {
  const {scope,at}=scenario();
  const {copy,anchor,cut}=exercise();
  const parent={scope,copy,anchor,baseAt:at(90)};
  const {link,departure,receipt,free}=sampleEvidence(cut.operations[0],at);
  const a=evidenceTrial(parent,'delivery',at(110),[link,departure,departure]);
  const b=evidenceTrial(parent,'delivery',at(160),[receipt,receipt],a.checkpoint);
  const c=evidenceTrial(parent,'fleet',at(160),[free]);
  assert.deepEqual([a.duplicates,b.duplicates],[1,1]);
  assert.deepEqual(b.view.imports.map(e=>e.units),[330]);
  assert.deepEqual([c.view.balances[0].reserved,c.view.fleet.reservedShips],[330,0]);
  return [cut,a.view,b.view,c.view].map(v=>({
    ensayo:v.trialId??'original',estado:v.operations[0].status,intentos:v.attempts,
    salidas:Number(v.operations[0].departureConfirmed),entregas:v.deliveries,
    recibido:v.imports?.[0]?.units??0,reserva:v.balances[0].reserved,
    gasto:v.balances[0].debited,disponible:v.balances[0].available,
    hueco:v.balances[1].space,barcos:v.fleet.availableShips
  }));
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))console.table(demo());
