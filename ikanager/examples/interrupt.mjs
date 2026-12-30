// En Windows la terminación forzada de Node da código 1 sin señal.
// Identificar el punto exacto antes de matar el proceso evita aceptar un fallo ajeno.
import {writeSync} from 'node:fs';
import assert from 'node:assert/strict';

export function interruptHere(stage) {
  if(process.platform==='win32')writeSync(1,'interrupt:'+stage);
  process.kill(process.pid,'SIGKILL');
}

export function assertInterrupted(child,stage) {
  assert.ifError(child.error);
  if(process.platform==='win32') {
    assert.equal(child.stdout,'interrupt:'+stage,child.stderr);
    assert.equal(child.status,1,child.stderr);
  } else assert.equal(child.signal,'SIGKILL',child.stderr);
}
