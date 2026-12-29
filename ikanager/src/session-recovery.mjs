// H2.5 · El diario compartido es la referencia. Una copia portátil solo aporta
// hechos y un punto conocido del historial. No contiene rutas ni permisos.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {scopeOf} from './shipment-events.mjs';
import {fields} from './operation-intent.mjs';
import {restoreReservations} from './reservations.mjs';
import {ATTEMPTS,decideAttempt} from './attempts.mjs';
import {check} from './trade-balance.mjs';
import {key} from './observations.mjs';

export const SESSIONS='sessions.transport.v1';
export const COPY='copy.transport.v1';
export const digest=(previous,value)=>createHash('sha256').update(previous).update(value).digest('hex');

export class RecoveryError extends Error {
  constructor(code,message) {
    super(message);
    this.name='RecoveryError';
    this.code=code;
  }
}

export function change(book,entry) {
  if(entry.kind==='refresh')return book.refresh(entry.reading);
  if(entry.kind==='batch')return book.reserveBatch(entry.requests);
  check(entry.kind==='event'&&['propose','cancel','evidence'].includes(entry.event?.kind),
    'Usar la vía de intento registrada');
  return book.record(entry.event);
}

// Un mismo reproductor valida el registro SQLite y la copia. No ejecuta
// callbacks. Cada justificante se recalcula con la información de ese paso.
export function replay(scope,model,seed,payloads,sequence,checksum) {
  check(model===ATTEMPTS||model===SESSIONS,'Modelo de diario incompatible');
  const initial=JSON.parse(seed);
  if(model===SESSIONS)fields(initial,['journalId','snapshot']);
  const journalId=model===SESSIONS?key(initial.journalId):null;
  const book=restoreReservations(scope,journalId?initial.snapshot:initial);
  const receipts=new Map(),history=[],hashes=[digest(model,seed)];
  for(const {payload,entry} of payloads) {
    if(entry.kind==='attempt') {
      const {request,recordedAt}=entry.receipt;
      const decision=decideAttempt(book,receipts,request,recordedAt);
      check(decision.outcome==='started'&&same(decision.receipt,entry.receipt),
        'Intento incompatible con el historial');
    } else change(book,entry);
    history.push(entry);
    hashes.push(digest(hashes.at(-1),payload));
  }
  const seq=history.length,hash=hashes.at(-1);
  check(seq===sequence&&hash===checksum,'Diario incompleto o modificado');
  return {book,receipts,seq,hash,hashes,history,initial,journalId};
}

export function encodeCopy(state) {
  return JSON.stringify({model:COPY,initial:state.initial,entries:state.history,
    sequence:state.seq,checksum:state.hash});
}

export function decodeCopy(text,account) {
  try {
    check(typeof text==='string','Se requiere texto JSON');
    const copy=JSON.parse(text);
    fields(copy,['model','initial','entries','sequence','checksum']);
    check(copy.model===COPY&&Array.isArray(copy.entries)&&copy.entries.length===copy.sequence,
      'Formato de copia incompatible');
    const scope=scopeOf(account);
    if(!same(scopeOf(copy.initial.snapshot.opening),scope))
      throw new RecoveryError('foreign_account','Copia de otro mundo o cuenta');
    const records=copy.entries.map(entry=>({entry,payload:JSON.stringify(entry)}));
    return replay(scope,SESSIONS,JSON.stringify(copy.initial),records,
      copy.sequence,copy.checksum);
  } catch(error) {
    if(error instanceof RecoveryError)throw error;
    throw new RecoveryError('invalid_copy','Copia incompleta, incompatible o dañada');
  }
}

// Sin una referencia disponible solo se muestran antecedentes. Se omiten
// la disponibilidad y los pasos que pudieran interpretarse como autorización.
export function inspectSessionCopy(text,account,at) {
  const state=decodeCopy(text,account);
  return {status:'historical',...brief(state,at)};
}

function brief(state,at) {
  const {attempts,deliveries,operations,commitments}=state.book.review(at);
  return {canWrite:false,sequence:state.seq,attempts,deliveries,commitments,
    operations:operations.map(({operationId,attemptId,status,assessment,nextCheck})=>({
      operationId,attemptId,status,finding:assessment?.finding??null,
      evidenceNeeded:['unknown','sent','review'].includes(status)?nextCheck:null}))};
}

// Otra conversación puede contrastar la copia con el último corte publicado
// por el anfitrión. La huella debe proceder de una referencia independiente.
// Ni siquiera este contraste habilita escrituras sin el diario vivo.
export function recoverPublishedSession(account,at,{previous,confirmed,checksum}) {
  const state=decodeCopy(confirmed,account);
  if(state.hash!==checksum)
    throw new RecoveryError('unconfirmed','Falta la confirmación independiente de esta copia');
  const prior=decodeCopy(previous,account);
  const {status,missingEntries}=compare(prior,state);
  return {status:'published',previousStatus:status,missingEntries,...brief(state,at)};
}

export function position({journalId,seq,hash}) {
  return {journalId,seq,hash};
}

// Una secuencia menor por sí sola no prueba que sea un antecesor.
// El historial actual debe contener exactamente ese punto.
export function compare(previous,current) {
  if(previous.journalId!==current.journalId)
    throw new RecoveryError('foreign_journal','La copia procede de otro diario');
  if(previous.seq>current.seq)
    throw new RecoveryError('ahead','El diario de referencia está por detrás de la copia');
  if(current.hashes[previous.seq]!==previous.hash)
    throw new RecoveryError('diverged','Los historiales no comparten el mismo comienzo');
  const missing=current.seq-previous.seq;
  return {status:missing?'stale':'current',canWrite:!missing,
    sessionSequence:previous.seq,currentSequence:current.seq,missingEntries:missing};
}
