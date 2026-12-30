// H3.1 · Interfaz de ensayo local. Nunca se conecta al juego.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {closeSync,openSync} from 'node:fs';
import {resolve} from 'node:path';
import {isDeepStrictEqual as same} from 'node:util';
import {check} from './trade-balance.mjs';
import {scopeOf} from './shipment-events.mjs';
import {transaction} from './observations.mjs';
import {provision,checkReference,attachHead,initializeHead,verifyHead,advanceHead}
  from './session-head.mjs';
import {RecoveryError,position,compare} from './session-recovery.mjs';
import {projection,simulate} from './offline-inventory.mjs';
import {coverage,stockOutlook} from './offline-coverage.mjs';
import {start,clean,change,review,brief,MODEL,CARGO} from './offline-model.mjs';
import {initialize,append,rebuild,recover,inMemory,pack} from './offline-store.mjs';

function connect(ref) {
  const db=new DatabaseSync(ref.file,{timeout:5000});
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF');
    attachHead(db,ref);
    return db;
  } catch(error) {db.close();throw error;}
}

export function createOffline(path,scope,rules) {
  const seed=clean({model:rules.resources?CARGO:MODEL,journalId:randomUUID(),scope,rules});
  const state=start(seed,scope);
  const ref={...provision(resolve(path),scope,state.journalId),scenarioId:scope.scenarioId};
  const db=connect(ref);
  try {
    transaction(db,()=>{
      initialize(db,state,'live');
      initializeHead(db,state.journalId,state.hash);
    },true);
    return ref;
  } finally {db.close();}
}

function decoded(scope,copy) {
  check(typeof copy==='string','Se requiere una copia JSON');
  return inMemory(scope,JSON.parse(copy));
}

export function openOffline(reference,account,copy) {
  const ref=clean(reference),scope=clean(account);
  checkReference(ref,scopeOf(scope));
  check(scope.scenarioId===ref.scenarioId,'Otro escenario');
  let cursor=copy===undefined?null:position(decoded(scope,copy));
  const db=connect(ref);

  // La consulta, la validación del cursor y el cambio ocurren bajo el mismo
  // bloqueo. El estado en memoria se descarta tras cualquier fallo.
  function run(fn,{write=false,sync=false,current=false}={}) {
    let next;
    const value=transaction(db,()=>{
      checkReference(ref,scopeOf(scope));
      const state=recover(db,scope,'live');
      check(state.journalId===ref.journalId,'Diario de otra sesión');
      verifyHead(db,state);
      const info=compare(cursor??position(state),state);
      if(!info.canWrite&&(write||current))throw new RecoveryError('stale_session','Sincronizar antes de escribir');
      const output=fn(state,info);
      checkReference(ref,scopeOf(scope));
      if(!cursor||write||sync)next=position(state);
      return output;
    },write);
    if(next)cursor=next;
    return value;
  }
  try {run(()=>{});} catch(error) {db.close();throw error;}

  // El lote permite cargar una serie de lecturas ya normalizadas. Se conserva
  // una entrada completa por cambio y se comprueba la reconstrucción al final.
  function writeAll(type,inputs,stamp) {
    const requests=clean(inputs);
    check(Array.isArray(requests)&&requests.length,'Lote de escritura vacío');
    return run(state=>{
      const previous=position(state),tables=projection(db);
      const results=requests.map(request=>{
        const at=stamp===undefined?request.recordedAt:stamp;
        const {entry,result}=change(state,tables,type,request,at);
        if(entry)append(db,state,entry);
        return result;
      });
      if(state.seq!==previous.seq) {
        advanceHead(db,previous,state.seq,state.hash);
        // Una escritura puede terminar sin error y dejar tablas incompletas.
        // Cotejar todavía bajo el bloqueo para poder revertir también el control.
        const stored=recover(db,scope,'live');
        check(same(position(stored),position(state)),'El corte guardado no coincide');
        verifyHead(db,stored);
      }
      return results;
    },{write:true});
  }
  function write(type,input,at=input.recordedAt) {
    return writeAll(type,[input],at)[0];
  }
  async function tryOnce(request,at,simulateTransport) {
    check(typeof simulateTransport==='function','Se requiere un simulador de ensayo');
    const result=write('attempt',request,at);
    // Fuera de la transacción, solo en el proceso que confirmó el intento.
    if(result.outcome==='started')await simulateTransport(structuredClone(result.receipt));
    return result;
  }

  return {
    capture:page=>write('capture',page),
    captureBatch:pages=>writeAll('capture',pages),
    simulate:input=>run(state=>{
      const request=clean(input);
      return request.kind==='coverage'?coverage(state,request):simulate(state,request);
    },{current:true}),
    stockOutlook:input=>run(state=>stockOutlook(state,clean(input)),{current:true}),
    propose:event=>write('propose',event),
    beginRound:event=>write('beginRound',event),
    withdrawRound:event=>write('withdrawRound',event),
    reserve:request=>write('reserve',request),
    reservationStatus:id=>run(s=>s.outcomes.get(id)??
      s.requests.get(JSON.stringify(['reserve',id]))?.result??null,{current:true}),
    tryOnce,
    recordEvidence:event=>write('evidence',event),
    review:at=>run((s,info)=>info.canWrite?review(s,at):
      {...brief(review(s,at)),status:'stale',next:'synchronize',missingEntries:info.missingEntries}),
    synchronize:at=>run(s=>s.book?review(s,at):position(s),{sync:true}),
    position:()=>run(position,{current:true}),
    checkpoint:()=>run(s=>JSON.stringify(pack(s)),{current:true}),
    exportCut:()=>run(s=>({copy:JSON.stringify(pack(s)),anchor:position(s)}),{current:true}),
    close:()=>{if(db.isOpen)db.close();}
  };
}

// Una copia por sí sola no acredita vigencia. El anfitrión conserva la posición
// de exportCut() por separado del archivo que quiere comprobar.
function historical(state,at,anchor) {
  const view=review(state,at);
  if(anchor===undefined)return brief(view);
  if(!same(position(state),anchor))throw new RecoveryError('unconfirmed','Referencia de corte incorrecta');
  return {status:'verified_archive',canWrite:false,view};
}

export function inspectCopy(scope,copy,at) {
  return historical(decoded(scope,copy),at);
}

export function readArchive(path,scope,at,anchor) {
  const db=new DatabaseSync(path,{readOnly:true});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    return transaction(db,()=>historical(recover(db,scope,'archive'),at,anchor));
  } finally {db.close();}
}

export function restoreForReview(path,scope,copy,at,anchor) {
  const data=JSON.parse(copy);
  historical(inMemory(scope,data),at,anchor);
  const file=resolve(path);
  closeSync(openSync(file,'wx',0o600));
  const db=new DatabaseSync(file);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF');
    transaction(db,()=>rebuild(db,scope,data),true);
  } finally {db.close();}
  return readArchive(file,scope,at,anchor);
}
