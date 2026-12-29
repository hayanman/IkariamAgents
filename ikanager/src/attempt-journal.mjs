// H2.3 y H2.5 · Diario de ensayo separado de cualquier sesión operativa.
import {DatabaseSync} from 'node:sqlite';
import {closeSync,openSync,lstatSync} from 'node:fs';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {provision,checkReference,attachHead,initializeHead,verifyHead,advanceHead}
  from './session-head.mjs';
import {scopeOf} from './shipment-events.mjs';
import {transaction} from './observations.mjs';
import {restoreReservations} from './reservations.mjs';
import {ATTEMPTS,decideAttempt,nextStep} from './attempts.mjs';
import {check} from './trade-balance.mjs';
import {SESSIONS,RecoveryError,digest,change,replay,position,compare,encodeCopy,decodeCopy}
  from './session-recovery.mjs';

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

function connect(file,ref) {
  const db=new DatabaseSync(file,{timeout:5000});
  try {
    db.exec('PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF');
    if(ref)attachHead(db,ref);
    return db;
  } catch(e) {db.close();throw e;}
}

// La creación es explícita y exclusiva. Abrir una ruta inexistente jamás
// debe sustituir un diario perdido por uno vacío y habilitar otro intento.
function create(path,account,snapshot,journalId) {
  const opening=restoreReservations(scopeOf(account),clean(snapshot)).snapshot();
  const model=journalId?SESSIONS:ATTEMPTS;
  const seed=JSON.stringify(journalId?{journalId,snapshot:opening}:opening);
  const file=resolve(path);
  const ref=journalId?provision(file,account,journalId):null;
  if(!ref)closeSync(openSync(file,'wx',0o600));
  const db=connect(file,ref);
  try {
    transaction(db,()=>{
      db.exec(schema);
      const hash=digest(model,seed);
      db.prepare('INSERT INTO journal VALUES (1,?,?,0,?)').run(model,seed,hash);
      if(ref)initializeHead(db,journalId,hash);
    },true);
  } finally {db.close();}
  return ref;
}

export function createAttemptJournal(path,account,snapshot) {
  create(path,account,snapshot,null);
}

// El anfitrión conserva esta referencia fuera de las copias.
export function createSessionJournal(path,account,snapshot) {
  return create(path,account,snapshot,randomUUID());
}

function* payloads(db) {
  let seq=0;
  for(const row of db.prepare('SELECT * FROM entries ORDER BY seq').iterate()) {
    check(row.seq===++seq,'Hueco en el diario');
    const entry=JSON.parse(row.payload);
    const id=entry.kind==='attempt'?entry.receipt.request:null;
    check(row.operation_id===(id?.operationId??null)&&row.attempt_id===(id?.attemptId??null),
      'Índice de intento inválido');
    yield {payload:row.payload,entry};
  }
}

function recover(db,scope,ref) {
  const h=db.prepare('SELECT * FROM journal WHERE id=1').get();
  check(h?.model===(ref?SESSIONS:ATTEMPTS),'Formato del diario incompatible');
  const state=replay(scope,h.model,h.seed,payloads(db),h.last_seq,h.checksum);
  if(ref&&ref.journalId!==state.journalId)
    throw new RecoveryError('foreign_journal','Se ha abierto otro diario de referencia');
  if(ref)verifyHead(db,state);
  return state;
}

function append(db,state,entry) {
  const value=JSON.stringify(entry),id=entry.receipt?.request,seq=state.seq+1;
  const inserted=db.prepare('INSERT INTO entries VALUES (?,?,?,?)')
    .run(seq,value,id?.operationId??null,id?.attemptId??null);
  check(inserted.changes===1,'Entrada sin confirmar');
  const hash=digest(state.hash,value);
  const updated=db.prepare('UPDATE journal SET last_seq=?, checksum=? WHERE id=1 AND last_seq=?')
    .run(seq,hash,state.seq);
  check(updated.changes===1,'Conflicto al guardar el diario');
  if(state.journalId) {
    advanceHead(db,state,seq,hash);
    verifyHead(db,{journalId:state.journalId,seq,hash});
  }
  Object.assign(state,{seq,hash});
}

// Se conserva la interfaz de ensayo H2.3 para sus diarios de un solo archivo.
// Los diarios H2.5 requieren la referencia y el control de vigencia.
export function openAttemptJournal(path,account) {
  return open(resolve(path),scopeOf(account));
}

export function openTransportSession(reference,account,copy) {
  const scope=scopeOf(account),ref=structuredClone(reference);
  checkReference(ref,scope);
  const previous=copy===undefined?undefined:position(decodeCopy(copy,scope));
  return open(ref.file,scope,ref,previous);
}

function open(file,scope,ref,cursor) {
  check(lstatSync(file).isFile(),'Se requiere un archivo de diario existente');
  const db=connect(file,ref);
  // El cotejo y la decisión de escritura se realizan bajo el mismo bloqueo.
  // El cursor de esta sesión solo avanza si COMMIT tuvo éxito.
  function run(fn,write=false,synchronize=false) {
    let next;
    const result=transaction(db,()=>{
      if(ref)checkReference(ref,scope);
      const state=recover(db,scope,ref);
      let recovery;
      if(ref) {
        recovery=compare(cursor??position(state),state);
        if(write&&!recovery.canWrite)
          throw new RecoveryError('stale_session','Actualizar la sesión antes de escribir');
        if(synchronize)recovery=compare(position(state),state);
      }
      const value=fn(state,recovery);
      if(ref) {
        checkReference(ref,scope);
        if(!cursor||write||synchronize)next=position(state);
      }
      return value;
    },write);
    if(next)cursor=next;
    return result;
  }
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

  function review(at,synchronize=false) {
    return run(({book,receipts,seq},recovery)=>{
      const view=book.review(at);
      for(const op of view.operations) {
        op.next=recovery&&!recovery.canWrite?'synchronize':nextStep(op);
        op.attemptReceipt=receipts.get(op.attemptId)??null;
      }
      return {...view,journalModel:ref?SESSIONS:ATTEMPTS,sequence:seq,...(ref?{recovery}:{})};
    },false,synchronize);
  }

  async function tryOnce(input,at,simulate) {
    check(typeof simulate==='function','Falta el simulador de prueba');
    const request=clean(input);
    let decision;
    try {
      decision=run(state=>{
        const result=decideAttempt(state.book,state.receipts,request,at);
        if(result.outcome==='started')append(db,state,{kind:'attempt',receipt:result.receipt});
        return result;
      },true);
    } catch(error) {
      if(error instanceof RecoveryError&&error.code==='stale_session')
        return {outcome:'blocked',reason:error.code,next:'synchronize'};
      throw error;
    }
    // Solo el proceso que acaba de confirmar la escritura puede continuar.
    // Una excepción aquí conserva el intento. El retorno del simulador
    // tampoco demuestra la salida física ni la llegada de mercancías.
    if(decision.outcome==='started')await simulate(structuredClone(decision.receipt));
    return decision;
  }

  function checkpoint() {
    return run((state,recovery)=>{
      if(!recovery.canWrite)throw new RecoveryError('stale_session','Actualizar antes de guardar');
      return encodeCopy(state);
    });
  }

  return {review:at=>review(at),tryOnce,record:event=>write({kind:'event',event}),
    ...(ref?{synchronize:at=>review(at,true),checkpoint}:{}),
    refresh:reading=>write({kind:'refresh',reading}),
    reserveBatch:requests=>write({kind:'batch',requests}),close:()=>db.close()};
}
