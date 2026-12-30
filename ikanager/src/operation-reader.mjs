// H4.1 · Adaptador local. El anfitrión administra el directorio de permisos.
// Al cliente solo se le entrega la función devuelta por operationReader.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {closeSync,openSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {fields} from './operation-intent.mjs';
import {scopeOf} from './shipment-events.mjs';
import {key,transaction} from './observations.mjs';
import {check} from './trade-balance.mjs';
import {utc} from './wine.mjs';
import {checkReference,attachHead,verifyHead} from './session-head.mjs';
import {compare,position} from './session-recovery.mjs';
import {recover,inMemory} from './offline-store.mjs';
import {review} from './offline-model.mjs';
import {operationCard} from './operation-card.mjs';

const scopeFor=ref=>({...scopeOf(ref),scenarioId:key(ref.scenarioId)});
function readOnly(file,fn) {
  const db=new DatabaseSync(file,{readOnly:true,timeout:5000});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    return fn(db);
  } finally {db.close();}
}

// Valida ambas bases en una sola transacción. La reconstrucción escribe
// únicamente en memoria. No hay un intervalo entre la ficha y su historial.
function live(ref,fn) {
  const scope=scopeFor(ref),account=scopeOf(scope);
  checkReference(ref,account);
  return readOnly(ref.file,db=>{
    attachHead(db,ref);
    return transaction(db,()=>{
      checkReference(ref,account);
      const state=recover(db,scope,'live');
      check(state.journalId===ref.journalId,'Diario incorrecto');
      verifyHead(db,state);
      const result=fn(state);
      checkReference(ref,account);
      return result;
    });
  });
}

export function createDirectory(file) {
  closeSync(openSync(file,'wx',0o600));
  const db=new DatabaseSync(file);
  try {
    db.exec(`
      CREATE TABLE bindings (
        reference TEXT PRIMARY KEY, journal TEXT NOT NULL, alias TEXT NOT NULL,
        world TEXT NOT NULL, account TEXT NOT NULL, scenario TEXT NOT NULL,
        locator TEXT NOT NULL, UNIQUE(journal,alias)
      ) STRICT;
      CREATE TABLE readers (
        subject TEXT NOT NULL, reference TEXT NOT NULL REFERENCES bindings(reference),
        PRIMARY KEY(subject,reference)
      ) STRICT;`);
  } finally {db.close();}
}

// Volver a registrar sustituye los permisos sin cambiar la referencia.
// Una lista vacía revoca el acceso incluso si el diario está desconectado.
export function setReaders(file,ref,alias,subjects) {
  key(alias);
  const scope=scopeFor(ref);
  check(Array.isArray(subjects)&&new Set(subjects.map(key)).size===subjects.length,'Lista inválida');
  if(subjects.length)live(ref,state=>check(state.entries.some(e=>
    e.type==='propose'&&e.request.operationId===alias),'Operación desconocida'));
  const db=new DatabaseSync(file,{timeout:5000});
  try {
    return transaction(db,()=>{
      const row=db.prepare('SELECT * FROM bindings WHERE journal=? AND alias=?').get(ref.journalId,alias);
      const reference=row?.reference??'op_'+randomUUID();
      if(row)check(same(JSON.parse(row.locator),ref),'La referencia ya está vinculada');
      else {
        check(subjects.length,'Operación desconocida');
        db.prepare('INSERT INTO bindings VALUES(?,?,?,?,?,?,?)').run(reference,ref.journalId,alias,
          scope.worldId,scope.accountId,scope.scenarioId,JSON.stringify(ref));
      }
      db.prepare('DELETE FROM readers WHERE reference=?').run(reference);
      const grant=db.prepare('INSERT INTO readers VALUES(?,?)');
      for(const subject of subjects)grant.run(subject,reference);
      return reference;
    },true);
  } finally {db.close();}
}

function resolve(db,session,query) {
  const {worldId,accountId}=scopeOf(session);
  const byRef=Object.hasOwn(query,'reference');
  fields(query,byRef?['reference','cut']:['alias','scenario','cut']);
  const value=key(byRef?query.reference:query.alias);
  const scenario=Object.hasOwn(query,'scenario')?key(query.scenario):null;
  if(Object.hasOwn(query,'cut'))key(query.cut);
  // Solo las coincidencias ya autorizadas participan en la desambiguación.
  return db.prepare(`SELECT b.* FROM readers r JOIN bindings b USING(reference)
    WHERE r.subject=? AND b.world=? AND b.account=?
      AND ${byRef?'b.reference':'b.alias'}=? AND (? IS NULL OR b.scenario=?)
    ORDER BY b.scenario,b.reference`).all(key(session.subject),worldId,accountId,value,scenario,scenario);
}

function readArchive(ref,archive,fn) {
  fields(archive,['copy','file','anchor','at']);
  const {copy,file}=archive;
  check((copy===undefined)!==(file===undefined),'Se requiere un solo origen histórico');
  const scope=scopeFor(ref);
  if(file===undefined)return fn(inMemory(scope,JSON.parse(copy)));
  return readOnly(file,db=>transaction(db,()=>fn(recover(db,scope,'archive'))));
}

function inspect(row,session,query,clock,archive) {
  const ref=JSON.parse(row.locator);
  check(same(scopeFor(ref),{worldId:row.world,accountId:row.account,scenarioId:row.scenario})&&
    ref.journalId===row.journal,'Vínculo incoherente');
  if(archive!==undefined)return readArchive(ref,archive,state=>{
    // Conservamos el instante de evaluación que guardó el anfitrión.
    // Una copia sin contraste jamás se presenta como el estado actual.
    const {anchor,at}=archive;
    check(state.journalId===row.journal,'Otro archivo');
    const view=review(state,utc(at));
    if(anchor===undefined) {
      const op=view.operations.find(o=>o.operationId===row.alias);
      check(op,'Operación ausente');
      const hold=view.commitments.find(c=>c.operationId===row.alias);
      return {status:'historical',canWrite:false,alias:row.alias,at,sequence:view.sequence,
        state:op.status,attempted:!!op.attemptId,blockDuplicate:op.blockDuplicate,
        retained:op.protectCargo?hold?.cargo??{}:{},ships:hold?.ships??0,
        message:'Copia sin contrastar. Solo antecedentes. Consulta el diario vigente.'};
    }
    check(same(position(state),anchor),'Corte sin confirmar');
    return operationCard(view,state.entries,row,query.cut,'verified_archive');
  });
  return live(ref,state=>{
    if(session.cursor!==undefined) {
      const {seq,hash}=session.cursor;
      check(Number.isSafeInteger(seq)&&seq>=0&&typeof hash==='string','Posición inválida');
      const info=compare(session.cursor,state);
      if(!info.canWrite)return {status:'stale',canWrite:false,next:'synchronize',
        message:'Sesión desfasada. Sincroniza antes de continuar.'};
    }
    return operationCard(review(state,utc(clock())),state.entries,row,query.cut,'current');
  });
}

const unavailable=()=>({status:'unavailable',canWrite:false,message:'Operación no disponible'});
const now=()=>new Date().toISOString().replace(/\.\d{3}Z$/,'Z');

// authenticate, clock y archive pertenecen al anfitrión de confianza.
// No se aceptan como atributos de la consulta. Cada apertura revalida el acceso.
export function operationReader({directory,authenticate,clock=now,archive,onError}) {
  return query=>{
    try {
      const session=authenticate();
      return readOnly(directory,db=>transaction(db,()=>{
        const rows=resolve(db,session,query);
        if(!rows.length)return unavailable();
        if(rows.length>1)return {status:'ambiguous',canWrite:false,
          message:'Elige el escenario de la operación.',
          options:rows.map(({scenario,reference})=>({scenario,reference}))};
        return inspect(rows[0],session,query,clock,archive);
      }));
    } catch(error) {
      // Los errores internos nunca salen en la respuesta del cliente.
      onError?.(error);
      return unavailable();
    }
  };
}
