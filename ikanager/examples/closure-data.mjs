// Historias H3.5 sintéticas con un solo intento. Las huellas se guardan fuera del soporte ensayado.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {scenario} from './offline-case.mjs';
import {historyPages} from './offline-history.mjs';
import {start,MODEL,change,review,brief} from '../src/offline-model.mjs';
import {initialize,append,pack,inMemory} from '../src/offline-store.mjs';
import {projection} from '../src/offline-inventory.mjs';
import {position} from '../src/session-recovery.mjs';

export const sha=s=>createHash('sha256').update(s).digest('hex');
export const encode=s=>gzipSync(s,{level:6}).toString('base64');
export const decode=s=>gunzipSync(Buffer.from(s,'base64'),{maxOutputLength:8000000}).toString('utf8');
export function generateHistory(count){
  assert.ok([0,100,1000,5000].includes(count));
  const x=scenario(),{scope,rules,at,plan,reservation,request}=x;
  const seed={model:MODEL,journalId:'00000000-0000-4000-8000-'+String(count).padStart(12,'0'),scope,rules};
  const db=new DatabaseSync(':memory:');
  try {
    const s=start(seed,scope);
    db.exec('PRAGMA foreign_keys=ON; BEGIN');
    initialize(db,s,'archive');
    const tables=projection(db);
    const step=(type,r,t=r.recordedAt)=>{
      const {entry,result}=change(s,tables,type,r,t);
      assert.ok(entry);append(db,s,entry);return result;
    };
    for(const page of historyPages(x,count))step('capture',page);
    step('propose',{...plan,stateVersion:String(count+1)});
    const hold=step('reserve',reservation);
    assert.ok(hold.accepted);
    const intent={...request,expectedVersion:hold.version};
    assert.equal(step('attempt',intent,at(3)).outcome,'started');
    db.exec('COMMIT');
    const copy=JSON.stringify(pack(s)),anchor=position(s),knownAt=at(90);
    const expected=review(s,knownAt);
    const restored=inMemory(scope,JSON.parse(copy));
    assert.deepEqual(review(restored,knownAt),expected);
    assert.deepEqual([expected.sequence,expected.attempts,expected.deliveries,expected.operations[0].status],
      [count+4,1,0,'unknown']);
    // Una vista exacta solo es válida para su ámbito, instante y revisión.
    const quick=JSON.stringify({scope,knownAt,anchor,view:expected});
    return {copy,quick,info:{scope,knownAt,anchor,bytes:Buffer.byteLength(copy),
      summary:Buffer.byteLength(JSON.stringify(brief(expected))),detail:Buffer.byteLength(JSON.stringify(expected)),
      original:sha(copy),view:sha(quick)}};
  }finally{db.close();}
}
