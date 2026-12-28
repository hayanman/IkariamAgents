// H1.5.5.2. Ejecutar sin red en Node 24. Solo el modo --muestras expone
// las tablas de prueba, generadas con datos ficticios para medir su tamaño.
import assert from 'node:assert/strict';
import {openLedger} from '../src/store.mjs';
import {resources} from '../src/catalog.mjs';
import {labels} from '../src/readings.mjs';
import {createCollector,stockBrief} from '../src/collector.mjs';
import {packMaterials,unpackMaterials} from '../src/material-batch.mjs';

const ledger=openLedger(':memory:');
const account={worldId:'demo',accountId:'prueba'};
const cityIds=Array.from({length:9},(_,i)=>String(500001+i));
const goods=['wine','crystal','marble','sulfur','wine','marble','crystal','marble','sulfur'];
const productionByCity=Object.fromEntries(cityIds.map((id,i)=>[id,['wood',goods[i]]]));
const at=m=>'2026-01-03T10:'+String(m).padStart(2,'0')+':00Z';

function table(r,m) {
  const rows=cityIds.map((id,i)=>{
    const number=(i+1)*(resources.indexOf(r)+1)*1153+(m>10&&i<3?10+i:0);
    const rate=productionByCity[id].includes(r)?String(1200+i*10)+'/h':'-';
    return [id,String(number),rate,...(r==='wine'?[(60+i)+'/h']:[])];
  });
  const sum=rows.reduce((s,row)=>s+Number(row[1]),0);
  return {clock:'03.01.2026 11:'+String(m).padStart(2,'0')+':00 CET',label:labels[r],
    rows:m%2?rows.toReversed():rows,transit:'0',total:String(sum),exact:null};
}

try {
  for (const cityId of cityIds)ledger.saveCity({...account,cityId,name:'Ciudad '+cityId});
  const collector=createCollector(ledger,{account,cityIds,productionByCity});
  const reports=resources.map(table);
  const packet=packMaterials(account,reports);
  const decoded=unpackMaterials(account,packet);
  async function take(r,m,report,previous) {
    // El ejemplo conoce qué filtros se cambiaron y cuándo. Un lector de
    // pantalla debe certificar esos hechos antes de usar este contrato.
    const request={view:'material:'+r,revision:'ejemplo-'+m};
    return collector.capture(request,()=>({...account,...request,report,previous,settled:true,
      proof:previous?'filter':'opened',recordedAt:at(m),observedAt:at(m)}));
  }
  for(const [i,report] of decoded.entries())await take(resources[i],i,report,decoded[i-1]);
  const q={knownAt:at(5),validFrom:at(0),premium:true};
  const {snapshot,brief}=collector.inspect(q);
  assert.equal(brief.vigentes,72);
  let reads=0;
  await collector.collectVisible({...q,open:'material:wine'},'innecesaria',()=>{reads++});
  assert.equal(reads,0);
  await take('wine',20,table('wine',20));
  const later={...q,knownAt:at(20)};
  const update=collector.brief(later,snapshot);
  const current=collector.inspect(later).snapshot;
  const wine=stockBrief(current,'wine');
  const changes=stockBrief(current,'wine',{previous:snapshot});
  const strict=collector.brief({...later,validFrom:at(20)});
  assert.equal(update.cambios,3);
  assert.equal(strict.vigentes,20);
  assert.equal(strict.aperturas,4);
  if (process.argv.includes('--muestras')) {
    for(const [name,value] of Object.entries({reports,packet,snapshot,brief,update,strict,wine,changes}))
      console.log(name+'\t'+JSON.stringify(value));
  } else console.log({brief,update,strict,reads});
} finally {ledger.close()}
