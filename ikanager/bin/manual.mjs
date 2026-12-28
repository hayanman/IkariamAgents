// Aviso de envíos sin manifiesto. El instante corresponde al aviso recibido.
// No simula una carga, no cambia cantidades y no contacta con el juego.
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {openLedger} from '../src/store.mjs';
import {utc} from '../src/wine.mjs';

function main([work,evidenceId,time,...extra]) {
  const path=join(work,'estado.sqlite');
  const read=name=>JSON.parse(readFileSync(join(work,name),'utf8'));
  const {mode}=read('sesion.json');
  if (extra.length || !['current','seed'].includes(mode) || !existsSync(path) ||
      existsSync(join(work,'candidato.json'))) throw new Error('Sesión cerrada');
  const {account}=read('perfil.json');
  const observedAt=utc(time);
  const recordedAt=new Date().toISOString().replace(/\.\d{3}Z$/,'Z');
  const ledger=openLedger(path);
  try {
    const result=ledger.shipments.ingest(account,[{kind:'session',source:'player',
      activity:'shipments',evidenceId,observedAt,recordedAt}]);
    return {guardados:result.inserted,repetidos:result.duplicates};
  } finally { ledger.close(); }
}

try {
  console.log(JSON.stringify(main(process.argv.slice(2))));
} catch {
  console.error('Aviso no registrado. Revisar la sesión, la identidad y la fecha.');
  process.exitCode=1;
}
