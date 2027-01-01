import {readFileSync} from 'node:fs';
import {sqliteAdapter} from '../tests/managed-db.mjs';
import {supplyCases} from './supply-cases.mjs';
import {supplyStore} from '../src/supply-store.mjs';
import {compareSupply} from '../src/supply-comparison.mjs';
import {planService} from '../src/plan-store.mjs';
import {planCases} from './plan-cases.mjs';

const db=sqliteAdapter();
try {
  for(const name of ['supply','plan'])db.raw.exec(readFileSync(new URL('../src/'+name+'.sql',import.meta.url),'utf8'));
  const [reading]=await supplyStore(db).record([supplyCases()[0]]);
  const proposal=(await compareSupply(reading)).alternativas[0].id;
  const rows=[];
  for(const [name,commands] of Object.entries(planCases(proposal))){
    let r;
    for(const c of commands)r=await planService(db,c.nombre,c.argumentos,{service:true});
    const {viajes,salidas,entregas,saldos,flota}=r;
    rows.push({plan:name,viajes:viajes.map(v=>v.operacion+' '+v.estado).join(' · '),
      salidas,entregas,asignable:saldos.map(x=>x.asignable).join(' / '),mercantes:flota.retenidos});
    if(process.argv[2]===name)console.log(JSON.stringify(r,null,2));
  }
  if(!process.argv[2])console.table(rows);
}finally{db.close();}
