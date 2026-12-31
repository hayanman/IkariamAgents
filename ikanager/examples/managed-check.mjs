// Devuelve los cuatro estados al lector de referencia, en archivos nuevos.
// El ancla se calcula con el motor local y las entradas ficticias conocidas.
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {restoreForReview} from '../src/offline-session.mjs';
import {trace} from './managed-fixture.mjs';

export function verifyExport(data,{sealed=true}={}) {
  const dir=mkdtempSync(join(tmpdir(),'h42-verify-'));
  const summary=[];
  try {
    assert.deepEqual(Object.keys(data).sort(),['copy-a','copy-b','live','race']);
    for(const slot of ['live','copy-a','copy-b','race']) {
      const current=data[slot],archived=slot.startsWith('copy-');
      const ref=trace({race:slot==='race',second:current.holds[0]?.operationId==='V-002'});
      const {copy,knownAt,view,seed}=ref;
      const anchor={journalId:seed.journalId,seq:copy.sequence,hash:copy.checksum};
      assert.equal(current.archive,archived);
      assert.equal(current.readOnly,archived||sealed);
      assert.deepEqual(current.copy,copy);
      assert.deepEqual(current.holds,view.commitments);
      assert.equal(current.version,view.version);
      const restored=restoreForReview(join(dir,slot+'.sqlite'),seed.scope,
        JSON.stringify(current.copy),knownAt,anchor);
      assert.equal(restored.canWrite,false);
      assert.deepEqual(restored.view,view);
      const [a,b]=view.balances;
      const hold=view.commitments[0];
      summary.push({slot,sequence:view.sequence,version:view.version,verified:true,
        operation:hold.operationId,wine:hold.cargo.wine,ships:hold.ships,
        available:a.available,space:b.space,deliveries:view.deliveries,
        attempts:view.attempts,free:view.fleet.availableShips,at:knownAt});
    }
    return summary;
  } finally {rmSync(dir,{recursive:true,force:true,maxRetries:3});}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  assert.ok(process.argv[2],'node ikanager/examples/managed-check.mjs export.json');
  console.table(verifyExport(JSON.parse(readFileSync(process.argv[2],'utf8'))));
}
