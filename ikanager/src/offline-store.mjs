// H3.1 · Historial verificable y proyecciones de una sola cuenta de ensayo.
import {DatabaseSync} from 'node:sqlite';
import {isDeepStrictEqual as same} from 'node:util';
import {fields} from './operation-intent.mjs';
import {transaction} from './observations.mjs';
import {check} from './trade-balance.mjs';
import {start,change,COPY,CARGO,CARGO_COPY} from './offline-model.mjs';
import {inventorySchema,projection,compareProjections} from './offline-inventory.mjs';

const schema=inventorySchema+`
  PRAGMA user_version=1;
  CREATE TABLE offline_meta (
    id INTEGER PRIMARY KEY CHECK(id=1), purpose TEXT NOT NULL, seed TEXT NOT NULL,
    seq INTEGER NOT NULL, checksum TEXT NOT NULL
  ) STRICT;
  CREATE TABLE offline_entries (
    seq INTEGER PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, payload TEXT NOT NULL,
    operation_id TEXT UNIQUE, attempt_id TEXT UNIQUE,
    CHECK((operation_id IS NULL)=(attempt_id IS NULL))
  ) STRICT;`;

export function initialize(db,state,purpose) {
  db.exec(schema);
  db.prepare('INSERT INTO offline_meta VALUES (1,?,?,0,?)')
    .run(purpose,JSON.stringify(state.seed),state.hash);
}

// Solo los inicios llevan identificadores en las dos columnas UNIQUE.
function indexOf(entry) {
  const request=entry.type==='attempt'?entry.request:null;
  return [entry.seq,entry.requestId,request?.operationId??null,request?.attemptId??null];
}

export function append(db,state,entry) {
  const [seq,id,op,attempt]=indexOf(entry);
  const added=db.prepare('INSERT INTO offline_entries VALUES(?,?,?,?,?)')
    .run(seq,id,JSON.stringify(entry),op,attempt);
  const updated=db.prepare('UPDATE offline_meta SET seq=?,checksum=? WHERE id=1 AND seq=? AND checksum=?')
    .run(seq,state.hash,seq-1,state.hashes[seq-1]);
  check(added.changes===1&&updated.changes===1,'Conflicto al guardar el historial');
}

export function pack(state) {
  return {model:state.seed.model===CARGO?CARGO_COPY:COPY,seed:state.seed,entries:state.entries,
    sequence:state.seq,checksum:state.hash};
}

function fromDatabase(db,purpose) {
  check(db.prepare('PRAGMA user_version').get().user_version===1,'Esquema incompatible');
  const meta=db.prepare('SELECT * FROM offline_meta WHERE id=1').get();
  check(meta?.purpose===purpose,'Tipo de base incompatible');
  const entries=db.prepare('SELECT * FROM offline_entries ORDER BY seq').all().map(row=>{
    const entry=JSON.parse(row.payload);
    check(same(indexOf(entry),[row.seq,row.request_id,row.operation_id,row.attempt_id]),
      'Índice de operación inconsistente');
    return entry;
  });
  const seed=JSON.parse(meta.seed);
  return {model:seed.model===CARGO?CARGO_COPY:COPY,seed,entries,sequence:meta.seq,checksum:meta.checksum};
}

// Se usa tanto para abrir el diario como para restaurar en una carpeta vacía.
// Una copia nunca aporta tablas derivadas, rutas de archivos ni permisos.
export function rebuild(db,scope,copy) {
  fields(copy,['model','seed','entries','sequence','checksum']);
  check(copy.model===(copy.seed?.model===CARGO?CARGO_COPY:COPY)&&
    Array.isArray(copy.entries)&&copy.entries.length===copy.sequence,
    'Copia incompleta o incompatible');
  const state=start(copy.seed,scope);
  initialize(db,state,'archive');
  const tables=projection(db);
  for(const item of copy.entries) {
    const {entry}=change(state,tables,item.type,item.request,item.recordedAt);
    check(entry&&same(entry,item),'Entrada o justificante irreproducible');
    append(db,state,entry);
  }
  check(state.hash===copy.checksum,'Huella de copia incorrecta');
  return state;
}

export function inMemory(scope,copy,live) {
  const temp=new DatabaseSync(':memory:');
  try {
    return transaction(temp,()=>{
      const state=rebuild(temp,scope,copy);
      if(live)compareProjections(live,temp);
      return state;
    },true);
  } finally {temp.close();}
}

export function recover(db,scope,purpose) {
  return inMemory(scope,fromDatabase(db,purpose),db);
}
