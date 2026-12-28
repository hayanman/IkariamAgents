// Desde la raíz con Node 24, sin red ni credenciales.
// Dos lecturas ficticias de la misma vista. Solo la segunda está confirmada.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openLedger} from '../src/store.mjs';
import {publishOnce,importDeliveries} from '../src/exchange.mjs';

const dir=mkdtempSync(join(tmpdir(),'ikanager-'));
const profile={
  binding:{host:'mundo.example',player:'Ejemplo'},
  account:{worldId:'mundo',accountId:'cuenta'},
  cityIds:['13','47'],productionByCity:{13:['wood','wine'],47:['wood','marble']}
};
const samples=[
  {proof:'retained',report:{clock:'03.01.2025 11:00:00 CET',label:'Vino',
    rows:[['13','2000','100/h','60/h'],['47','90','-','3/h']],transit:'0',total:'2090',exact:null}},
  {proof:'opened',report:{clock:'03.01.2025 11:00:02 CET',label:'Vino',
    rows:[['13','1600','100/h','60/h'],['47','90','-','3/h']],transit:'400',total:'2090',exact:null}}
];
const db=openLedger(join(dir,'ejemplo.sqlite'));
try {
  for (const id of profile.cityIds) db.saveCity({...profile.account,cityId:id,name:'Ciudad '+id});
  await publishOnce(dir,profile.binding,samples);
  const receive=()=>importDeliveries(db,profile,[join(dir,'data.json')],{
    validFrom:'2025-01-03T10:00:00Z',recordedAt:'2025-01-03T10:00:04Z',premium:true
  });
  const first=await receive();
  const again=await receive();
  assert.deepEqual([first.retenidas,first.insertados,first.vigentes,first.objetivo],[1,5,5,16]);
  assert.deepEqual([again.insertados,again.repetidos],[0,5]);
  console.log('Primera entrega',first);
  console.log('Al recibir la misma entrega',again);
} finally {
  db.close();
  rmSync(dir,{recursive:true,force:true});
}
