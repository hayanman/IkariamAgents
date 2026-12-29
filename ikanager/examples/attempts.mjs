// Ejecutar con Node 24. Solo se crea un directorio temporal de prueba.
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createAttemptJournal,openAttemptJournal} from '../src/attempt-journal.mjs';
import {account,at,prepared,route} from './attempt-case.mjs';

const dir=mkdtempSync(join(tmpdir(),'example-')),file=join(dir,'journal.sqlite');
const {snapshot,command}=prepared();
let journal,calls=0;
function show(minute) {
  const {operations:[op],attempts,deliveries}=journal.review(at(minute));
  console.log(JSON.stringify({time:at(minute),status:op.status,next:op.next,attempts,calls,deliveries}));
}
function evidence(minute,kind,source,details) {
  journal.record({kind:'evidence',eventId:kind,recordedAt:at(minute),fact:{kind,source,
    observedAt:at(minute),evidenceId:kind,movementId:'m',...details}});
}
try {
  createAttemptJournal(file,account,snapshot);
  journal=openAttemptJournal(file,account);
  show(1);
  await assert.rejects(journal.tryOnce(command,at(2),async()=>{calls++;throw Error('Corte de prueba');}),
    /Corte de prueba/);
  journal.close();
  journal=openAttemptJournal(file,account);
  const retry=await journal.tryOnce(command,at(10),()=>calls++);
  assert.equal(retry.outcome,'replay');
  assert.equal(calls,1);
  show(10);
  evidence(11,'link','review',{caseId:command.attemptId,basis:'Cotejo sintético del manifiesto'});
  evidence(12,'departure','movements',{...route,cargo:{wood:320}});
  show(12);
  evidence(13,'receipt','cities',{...route,cargo:{wood:320}});
  show(13);
  assert.equal(journal.review(at(13)).deliveries,1);
} finally {
  journal?.close();
  rmSync(dir,{recursive:true,force:true});
}
