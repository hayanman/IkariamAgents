// Importación local de un panel de veneración. No abre el navegador.
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {openLedger} from '../src/store.mjs';
import {parseShrine} from '../src/shrine.mjs';
import {pendingResources} from '../src/shrine-log.mjs';

function main([work,...extra]) {
  const local=name=>join(work,name);
  const read=name=>JSON.parse(readFileSync(local(name),'utf8'));
  const profile=read('perfil.json');
  if(extra.length||read('sesion.json').mode!=='current'||!existsSync(local('estado.sqlite'))||
      existsSync(local('candidato.json')))throw Error('Sesión cerrada');
  const {scope,settled,activeCityId,report}=JSON.parse(readFileSync(0,'utf8'));
  if(settled!==true||activeCityId!==report.cityId)throw Error('Panel sin acreditar');
  const item=parseShrine(report);
  const recordedAt=new Date().toISOString().replace(/\.\d+Z$/,'Z');
  const ledger=openLedger(local('estado.sqlite'));
  try {
    const saved=ledger.shrine.capture(profile,scope,[item],recordedAt);
    const status=ledger.shrine.outlook(profile.account,recordedAt);
    return {guardados:saved.inserted,repetidos:saved.duplicates,revisarSantuario:status.checkBy,
      renovarProduccion:pendingResources(profile,ledger.observations,status,recordedAt)};
  } finally {ledger.close();}
}
try {console.log(JSON.stringify(main(process.argv.slice(2))));}
catch {
  console.error(JSON.stringify({estado:'bloqueado',causa:'revisar_sesion_y_santuario'}));
  process.exitCode=1;
}
