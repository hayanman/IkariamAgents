// H3.2 · Continuaciones hipotéticas. La copia de origen nunca se abre para escritura.
import {DatabaseSync} from 'node:sqlite';
import {isDeepStrictEqual as same} from 'node:util';
import {key,transaction} from './observations.mjs';
import {check} from './trade-balance.mjs';
import {utc} from './wine.mjs';
import {fields} from './operation-intent.mjs';
import {digest,position} from './session-recovery.mjs';
import {change,clean,review} from './offline-model.mjs';
import {projection} from './offline-inventory.mjs';
import {append,rebuild,recover} from './offline-store.mjs';
import {shipmentLog} from './shipment-log.mjs';

const MODEL='trial.offline.evidence.v1';

// La recepción física puede existir antes de su atribución a un intento.
// Solo se presenta como recibida la que concuerda en los dos registros.
function credited(view,report) {
  const imports=[];
  for(const op of view.operations.filter(o=>o.receiptConfirmed)) {
    const c=report.cases.find(x=>x.caseId===op.attemptId);
    check(c?.status==='linked'&&c.movementId===op.movementId,'Vínculo de recepción incoherente');
    const effects=report.effects.filter(e=>e.movementId===op.movementId&&e.kind==='import');
    check(effects.length===Object.keys(op.cargo).length,'Faltan efectos de recepción');
    for(const [resource,units] of Object.entries(op.cargo)) {
      const effect=effects.find(e=>e.resource===resource);
      check(effect?.units===units&&effect.cityId===op.intent.destinationId,'Efecto de recepción incoherente');
      imports.push({...effect,operationId:op.operationId});
    }
  }
  check(new Set(imports.map(e=>e.id)).size===imports.length,'Recepción atribuida dos veces');
  return imports;
}

function savedEvents(saved,header) {
  if(saved===undefined)return [];
  const {data,hash}=saved;
  check(typeof data==='string'&&digest(MODEL,data)===hash,'Huella de ensayo incorrecta');
  const payload=JSON.parse(data);
  fields(payload,['header','events']);
  check(same(payload.header,header)&&Array.isArray(payload.events),'Ensayo o antecedente incompatible');
  return payload.events;
}

// El anfitrión proporciona una referencia independiente para el corte y, al
// reabrir, la huella del ensayo. El archivo adicional contiene solo pruebas.
export function evidenceTrial(parent,trialId,at,events=[],saved) {
  const {scope,copy,anchor,baseAt}=parent;
  check(utc(at)>=utc(baseAt)&&typeof copy==='string'&&Array.isArray(events),'Corte de ensayo incorrecto');
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF');
    return transaction(db,()=>{
      const state=rebuild(db,scope,JSON.parse(copy));
      check(same(position(state),anchor),'Se requiere la referencia del corte original');
      const initial=review(state,baseAt);
      check(initial.attempts>0,'Falta un intento previo');
      const header={model:MODEL,trialId:key(trialId),parent:position(state),baseAt};
      const prior=savedEvents(saved,header);
      const tables=projection(db),accepted=[];
      function record(event) {
        check(event.kind==='evidence','El ensayo solo admite evidencia');
        check(utc(event.recordedAt)>=baseAt&&event.recordedAt<=at,'Evidencia fuera del corte');
        const {entry}=change(state,tables,'evidence',event,event.recordedAt);
        if(!entry)return false;
        append(db,state,entry);
        accepted.push(entry.request);
        return true;
      }
      for(const event of prior)check(record(event),'Duplicado en el archivo de ensayo');
      for(const event of clean(events))record(event);
      const stored=recover(db,scope,'archive');
      check(same(position(stored),position(state)),'Ensayo irreproducible');
      // No exponer la posición interna como un nuevo corte de la sesión original.
      const {journalId,checksum,...view}=review(stored,at);
      check(view.attempts===initial.attempts,'Cambió el número de intentos');
      const imports=credited(view,shipmentLog(db).review(scope,at));
      const data=JSON.stringify({header,events:accepted});
      const inserted=accepted.length-prior.length;
      return {view:{...view,model:MODEL,trialId,simulated:true,canWrite:false,imports},
        inserted,duplicates:events.length-inserted,checkpoint:{data,hash:digest(MODEL,data)}};
    },true);
  } finally {db.close();}
}
