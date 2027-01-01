// Desde la raíz, con Node 24, ejecutar node ikanager/examples/supply-demo.mjs.
import {readFileSync} from 'node:fs';
import {sqliteAdapter} from '../tests/managed-db.mjs';
import {supplyCases} from './supply-cases.mjs';
import {supplyService} from '../src/supply-service.mjs';

const db=sqliteAdapter();
try {
  db.raw.exec(readFileSync(new URL('../src/supply.sql',import.meta.url),'utf8'));
  const [sample,...others]=supplyCases();
  const record=lote=>supplyService(db,'registrar_lectura',{lote},true);
  const compare=args=>supplyService(db,'comparar_envios',args);
  const first=(await record([sample])).recibos[0];
  const repeated=(await record([sample])).recibos[0];
  await record(others);
  const capture=process.argv[2]??'inicial';
  const base=capture==='bono'?{anterior:'bono',avanceMin:10}:
    ['deposito','otro-origen','renovada'].includes(capture)?{anterior:'inicial'}:{};
  const query={captura:capture,...base};
  if(process.argv[3]!==undefined)query.esperaMin=Number(process.argv[3]);
  const p=await compare(query);
  console.log('Vino · Ensayo local sin reservas · Madrid');
  console.log('Recibo inicial',first.recibo,'· Repetición idéntica',JSON.stringify(first)===JSON.stringify(repeated));
  console.log('Captura',p.captura,'·',p.madrid.evaluada,'·',p.corte);
  console.log('Agotamiento',p.madrid.agotamiento??p.cobertura.motivo);
  if(p.revision?.invalidada)console.table(p.revision.cambios);
  if(p.estado==='revisar')console.log(p.motivo);
  else console.table(p.alternativas.map((x,i)=>({
    ...p.madrid.alternativas[i],carga:x.carga??'—',estado:x.estado,
    corteSegundos:x.interrupcionSegundos,renovar:x.renovarAntesDeSalir,
    limite:x.faltaPor?.join(', ')??'—'
  })));
} finally {
  db.close();
}
