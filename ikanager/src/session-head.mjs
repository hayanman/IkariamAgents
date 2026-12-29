// H2.5 · Un segundo archivo conserva el último punto confirmado por el
// anfitrión. Nunca se rellena con los datos aportados al recuperar una sesión.
import {closeSync,lstatSync,openSync,unlinkSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {scopeOf} from './shipment-events.mjs';
import {check} from './trade-balance.mjs';
import {RecoveryError} from './session-recovery.mjs';

const witness=file=>file+'.head.sqlite';
function fileId(path) {
  const stat=lstatSync(path,{bigint:true});
  check(stat.isFile()&&stat.nlink===1n,'Se requiere el archivo de referencia original');
  return String(stat.dev)+'/'+String(stat.ino);
}

export function provision(file,account,journalId) {
  closeSync(openSync(file,'wx',0o600));
  try {
    closeSync(openSync(witness(file),'wx',0o600));
  } catch(error) {
    // Solo se retira el archivo vacío que acabamos de crear.
    unlinkSync(file);
    throw error;
  }
  return {...scopeOf(account),journalId,file,fileId:fileId(file),headId:fileId(witness(file))};
}

export function checkReference(ref,scope) {
  if(!ref?.journalId||!ref.fileId||!ref.headId||!ref.file||!same(scopeOf(ref),scope))
    throw new RecoveryError('unbound','Falta la referencia de esta cuenta');
  try {
    if(ref.fileId===fileId(ref.file)&&ref.headId===fileId(witness(ref.file)))return;
  } catch {}
  throw new RecoveryError('unavailable','Diario o control de vigencia ausente o sustituido');
}

// Ambos archivos son locales, en el mismo directorio. Se requiere el modo
// de reversión que permite confirmar las dos bases en una sola transacción.
export function attachHead(db,ref) {
  db.prepare('ATTACH DATABASE ? AS control').run(witness(ref.file));
  db.exec('PRAGMA control.synchronous=FULL');
  for(const name of ['main','control']) {
    const read=pragma=>db.prepare('PRAGMA '+name+'.'+pragma).get()[pragma];
    check(read('journal_mode')==='delete'&&read('synchronous')===2,
      'Se requiere un diario local con DELETE y FULL');
  }
}

export function initializeHead(db,id,hash) {
  db.exec('CREATE TABLE control.head (id INTEGER PRIMARY KEY CHECK(id=1), journal_id TEXT NOT NULL,'+
    'seq INTEGER NOT NULL, checksum TEXT NOT NULL) STRICT');
  db.prepare('INSERT INTO control.head VALUES(1,?,0,?)').run(id,hash);
}

export function verifyHead(db,state) {
  const h=db.prepare('SELECT * FROM control.head WHERE id=1').get();
  if(h?.journal_id!==state.journalId||h.seq!==state.seq||h.checksum!==state.hash)
    throw new RecoveryError('head_mismatch','El diario y el último registro confirmado no coinciden');
}

export function advanceHead(db,state,seq,hash) {
  const result=db.prepare('UPDATE control.head SET seq=?,checksum=? WHERE id=1 '+
    'AND journal_id=? AND seq=? AND checksum=?').run(seq,hash,state.journalId,state.seq,state.hash);
  check(result.changes===1,'No se pudo confirmar la vigencia del diario');
}
