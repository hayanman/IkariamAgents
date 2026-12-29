// H2.3 · Diario de ensayo separado de cualquier sesión operativa.
import {DatabaseSync} from 'node:sqlite';
import {closeSync,openSync,lstatSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {scopeOf} from './shipment-events.mjs';
import {transaction} from './observations.mjs';
import {restoreReservations} from './reservations.mjs';
import {ATTEMPTS,decideAttempt,nextStep} from './attempts.mjs';
import {check} from './trade-balance.mjs';

const schema=`
  CREATE TABLE journal (
    id INTEGER PRIMARY KEY CHECK(id=1), model TEXT NOT NULL, seed TEXT NOT NULL,
    last_seq INTEGER NOT NULL, checksum TEXT NOT NULL
  ) STRICT;
  CREATE TABLE entries (
    seq INTEGER PRIMARY KEY, payload TEXT NOT NULL, operation_id TEXT UNIQUE,
    attempt_id TEXT UNIQUE, CHECK((operation_id IS NULL)=(attempt_id IS NULL))
  ) STRICT;`;

function clean(input) {
  const result=structuredClone(input);
  check(same(result,JSON.parse(JSON.stringify(result))),'El diario requiere datos JSON');
  return result;
}
// Detección de cambios accidentales. Una copia completa antigua también
// puede ser coherente. No sirve para acreditar cuál es la última generación.
const digest=(prior,value)=>createHash('sha256').update(prior).update(value).digest('hex');

function connect(file) {
  const db=new DatabaseSync(file,{timeout:5000});
  try {
    db.exec('PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF');
    return db;
  } catch(e) {db.close();throw e;}
}

// La creación es explícita y exclusiva. Abrir una ruta inexistente jamás
// debe sustituir un diario perdido por uno vacío y habilitar otro intento.
export function createAttemptJournal(path,account,snapshot) {
  const seed=JSON.stringify(restoreReservations(scopeOf(account),clean(snapshot)).snapshot());
  const file=resolve(path);
  closeSync(openSync(file,'wx',0o600));
  const db=connect(file);
  try {
    transaction(db,()=>{
      db.exec(schema);
      db.prepare('INSERT INTO journal VALUES (1,?,?,0,?)').run(ATTEMPTS,seed,digest(ATTEMPTS,seed));
    },true);
  } finally {db.close();}
}

function change(book,entry) {
  if(entry.kind==='refresh')return book.refresh(entry.reading);
  if(entry.kind==='batch')return book.reserveBatch(entry.requests);
  check(entry.kind==='event'&&['propose','cancel','evidence'].includes(entry.event?.kind),
    'Usar la vía de intento registrada');
  return book.record(entry.event);
}

function recover(db,scope) {
  const h=db.prepare('SELECT * FROM journal WHERE id=1').get();
  check(h?.model===ATTEMPTS,'Formato del diario incompatible');
  const book=restoreReservations(scope,JSON.parse(h.seed));
  const receipts=new Map();
  let hash=digest(ATTEMPTS,h.seed),seq=0;
  for(const row of db.prepare('SELECT * FROM entries ORDER BY seq').iterate()) {
    check(row.seq===++seq,'Hueco en el diario');
    hash=digest(hash,row.payload);
    const entry=JSON.parse(row.payload);
    if(entry.kind==='attempt') {
      const {request,recordedAt}=entry.receipt;
      const decision=decideAttempt(book,receipts,request,recordedAt);
      check(decision.outcome==='started'&&same(decision.receipt,entry.receipt)&&
        request.operationId===row.operation_id&&request.attemptId===row.attempt_id,
        'Intento incompatible con el historial');
    } else {
      check(row.attempt_id===null&&row.operation_id===null,'Índice de intento inválido');
      change(book,entry);
    }
  }
  check(seq===h.last_seq&&hash===h.checksum,'Diario incompleto o modificado');
  return {book,receipts,hash,seq};
}

function append(db,state,entry) {
  const value=JSON.stringify(entry),id=entry.receipt?.request,seq=state.seq+1;
  const inserted=db.prepare('INSERT INTO entries VALUES (?,?,?,?)')
    .run(seq,value,id?.operationId??null,id?.attemptId??null);
  check(inserted.changes===1,'Entrada sin confirmar');
  const updated=db.prepare('UPDATE journal SET last_seq=?, checksum=? WHERE id=1 AND last_seq=?')
    .run(seq,digest(state.hash,value),state.seq);
  check(updated.changes===1,'Conflicto al guardar el diario');
}

export function openAttemptJournal(path,account) {
  const file=resolve(path),scope=scopeOf(account);
  check(lstatSync(file).isFile(),'Se requiere un archivo de diario existente');
  const db=connect(file);
  // Leer de nuevo bajo el bloqueo de escritura evita que dos procesos
  // tomen la decisión con la misma versión leída antes del bloqueo.
  const run=(fn,write=false)=>transaction(db,()=>fn(recover(db,scope)),write);
  try {run(()=>{});} catch(e) {db.close();throw e;}

  function write(input) {
    const entry=clean(input);
    return run(state=>{
      const count=state.book.snapshot().history.length;
      const result=change(state.book,entry);
      if(state.book.snapshot().history.length!==count)append(db,state,entry);
      return result;
    },true);
  }

  function review(at) {
    return run(({book,receipts,seq})=>{
      const view=book.review(at);
      for(const op of view.operations) {
        op.next=nextStep(op);
        op.attemptReceipt=receipts.get(op.attemptId)??null;
      }
      return {...view,journalModel:ATTEMPTS,sequence:seq};
    });
  }

  async function tryOnce(input,at,simulate) {
    check(typeof simulate==='function','Falta el simulador de prueba');
    const request=clean(input);
    const decision=run(state=>{
      const result=decideAttempt(state.book,state.receipts,request,at);
      if(result.outcome==='started')append(db,state,{kind:'attempt',receipt:result.receipt});
      return result;
    },true);
    // Solo el proceso que acaba de confirmar la escritura puede continuar.
    // Una excepción aquí conserva el intento. El retorno del simulador
    // tampoco demuestra la salida física ni la llegada de mercancías.
    if(decision.outcome==='started')await simulate(structuredClone(decision.receipt));
    return decision;
  }

  return {review,tryOnce,record:event=>write({kind:'event',event}),
    refresh:reading=>write({kind:'refresh',reading}),
    reserveBatch:requests=>write({kind:'batch',requests}),close:()=>db.close()};
}
