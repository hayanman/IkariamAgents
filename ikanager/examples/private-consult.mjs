// Reproducción local. Se crea el estado de prueba en memoria o se abre una
// exportación verificada de H4.2. No es necesaria una conexión al servicio.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {trace} from './managed-fixture.mjs';
import {verifyExport} from './managed-check.mjs';
import {queryFixture} from './private-fixture.mjs';
import {consultOperation} from '../src/private-query.mjs';

export function sampleHost(file) {
  let current;
  if(file) {
    const data=JSON.parse(readFileSync(file,'utf8'));
    verifyExport(data);
    current=data.live;
  } else {
    const {copy,view}=trace();
    current={copy,holds:view.commitments,version:view.version,archive:false,readOnly:true};
  }
  return {authorize:()=>true,read:()=>structuredClone(current),fixture:queryFixture()};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [fase='pendiente',vista='resumen',file]=process.argv.slice(2);
  const answer=await consultOperation(sampleHost(file),{operacion:'V-001',fase,vista});
  if(!answer) {
    console.error('Operación no disponible');
    process.exitCode=1;
  } else console.log(JSON.stringify(answer,null,2));
}
