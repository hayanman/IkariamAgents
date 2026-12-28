import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openLedger} from '../src/store.mjs';
import {createCollector,stockBrief} from '../src/collector.mjs';
import {packMaterials,unpackMaterials} from '../src/material-batch.mjs';
import {visibleMaterialPage} from '../src/visible-material.mjs';

const account={worldId:'mundo-privado',accountId:'cuenta-privada'};
const scope={account,cityIds:['10321','32010'],productionByCity:{10321:['wine']}};
const stamp=m=>'2026-03-01T10:'+String(m).padStart(2,'0')+':00Z';
const clock=m=>'01.03.2026 11:'+String(m).padStart(2,'0')+':00 CET';
const query={validFrom:stamp(0),knownAt:stamp(12),premium:true,open:'material:wine'};
const wine={label:'Vino',clock:clock(4),rows:[['10321','1.000','100/h','60/h'],['32010','0','-','25/h']],
  transit:'50',total:'1050',exact:'991001'};
const wood={label:'Madera',clock:clock(5),rows:[['32010','25','2/h'],['10321','500','115/h']],
  transit:'0',total:'525',exact:null};
const signal={view:'material:wine',revision:'apertura-1'};
function page(opts={}) {
  return {...account,...signal,proof:'opened',settled:true,report:wine,observedAt:stamp(4),
    recordedAt:stamp(4),...opts};
}
function open(t) {
  const db=openLedger(':memory:');
  t.after(()=>db.close());
  for(const cityId of scope.cityIds) db.saveCity({...account,cityId,name:'Ciudad '+cityId});
  return {db,c:createCollector(db,scope)};
}
const stock=(s,id,r)=>s.fields.find(f=>f.cityId===id&&f.resource===r&&f.field==='resource.stock');
function use(c,opts={}) {
  const payload=page(opts);
  return c.capture(payload,()=>payload);
}

test('dos módulos comparten una sola lectura sin devolver la tabla al modelo',async t=>{
  const {c}=open(t);
  let calls=0;
  const read=()=>{calls++;return page()};
  const a=c.capture(signal,read);
  const b=c.capture(signal,read);
  assert.equal(a,b);
  assert.throws(()=>c.capture({...signal,revision:'otra'},read),/ocupada/);
  const result=await a;
  assert.equal(result.inserted,5);
  assert.equal(calls,1);
  const summary=c.brief(query);
  assert.equal(summary.vigentes,5);
  assert.equal(summary.ausentes,8);
  assert.doesNotMatch(JSON.stringify(summary),/10321|32010|privad|1000|captureId|rows|html/);
});
test('un fallo del lector libera la pestaña sin insertar datos',async t=>{
  const {c}=open(t);
  await assert.rejects(c.capture(signal,()=>{throw new Error('interrupción')}),/interrupción/);
  assert.equal(c.brief(query).vigentes,0);
  assert.equal((await use(c)).status,'saved');
});
test('reordenar filas y reenviar la misma revisión después de reiniciar conserva la primera recepción',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'ikanager-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'datos.sqlite');
  let db=openLedger(file);
  try {
    for(const cityId of scope.cityIds)db.saveCity({...account,cityId,name:'Ciudad '+cityId});
    await use(createCollector(db,scope));
  } finally {db.close()}
  db=openLedger(file);
  try {
    const c=createCollector(db,scope);
    const result=await use(c,{recordedAt:stamp(9),report:{...wine,rows:wine.rows.toReversed()}});
    assert.equal(result.duplicates,5);
    assert.equal(result.status,'repeated');
    const f=stock(c.inspect(query).snapshot,'32010','wine');
    assert.equal(f.value,0);
    assert.equal(f.firstRecordedAt,stamp(4));
    await assert.rejects(use(c,{report:{...wine,total:'1002',transit:'2'}}),/Colisión/);
  } finally {db.close()}
});
test('rechazar una revisión con campos añadidos revierte también sus inserciones nuevas',async t=>{
  const {c,db}=open(t);
  await use(c);
  const patch=structuredClone(wine);
  patch.rows[1][2]='10/h';
  await assert.rejects(use(c,{report:patch}),/Colisión/);
  assert.equal(db.observations.since(account,stamp(0),stamp(12)).length,5);
  const removed=structuredClone(wine);
  removed.rows[0][2]='-';
  await assert.rejects(use(c,{report:removed}),/Colisión/);
});
test('un reloj avanzado y una tabla retenida no refrescan los saldos',async t=>{
  const {c}=open(t);
  await use(c);
  const result=await use(c,{proof:'retained',revision:'segunda',recordedAt:stamp(10),
    observedAt:stamp(10),report:{...wine,clock:clock(10)}});
  assert.equal(result.status,'retained');
  const summary=c.brief({...query,validFrom:stamp(7)});
  assert.equal(summary.caducados,5);
  assert.equal(summary.vigentes,0);
  assert.equal(summary.edadMaxSeg,null);
});
test('otra apertura confirmada con cifras iguales sí acredita la fecha sin anunciar cambios',async t=>{
  const {c}=open(t);
  await use(c);
  const before=c.inspect(query).snapshot;
  await use(c,{revision:'nueva',recordedAt:stamp(10),observedAt:stamp(10),report:{...wine,clock:clock(10)}});
  const summary=c.brief({...query,validFrom:stamp(7)},before);
  assert.equal(summary.vigentes,5);
  assert.equal(summary.edadMaxSeg,120);
  assert.equal(summary.cambios,0);
});
test('una caducidad cambia el estado aunque el saldo no haya variado',async t=>{
  const {c}=open(t);
  await use(c);
  const before=c.inspect(query).snapshot;
  const next=c.inspect({...query,validFrom:stamp(5)},before);
  assert.equal(next.brief.cambios,5);
  assert(next.changes.every(r=>r.after.status==='stale'&&r.after.value===null));
  for (const patch of [{accountId:'ajena'},{worldId:'otro'},{knownAt:stamp(13)},{fields:before.fields.slice(1)}])
    assert.throws(()=>c.brief(query,{...before,...patch}));
});
test('cambio de filtro exige otra tabla y no admite ciudad, revisión ni ámbito equivocados',async t=>{
  const {c}=open(t);
  for (const patch of [{worldId:'otro'},{accountId:'otra'},{view:'material:wood'},{revision:'otra'},
      {settled:false},{proof:'reloj'},{proof:'filter'},{proof:'filter',previous:wine},
      {report:{...wine,total:'1049'}},{report:{...wine,rows:wine.rows.slice(1)}}])
    await assert.rejects(c.capture(signal,()=>page(patch)));
  assert.equal(c.brief(query).vigentes,0);
  const ok=await use(c,{proof:'filter',previous:wood});
  assert.equal(ok.inserted,5);
});
test('dos saldos incompatibles se bloquean incluso con presupuesto cero',async t=>{
  const {c}=open(t);
  await use(c);
  const report=structuredClone(wine);
  report.rows[0][1]='999';
  report.total='1049';
  await use(c,{report,revision:'otra'});
  const audit=c.inspect({...query,open:null,budget:0});
  assert.equal(audit.brief.estado,'conflicto');
  assert.equal(audit.brief.conflictos,1);
  assert.equal(audit.brief.sinCubrir,9);
  assert.equal(stock(audit.snapshot,'10321','wine').value,null);
});
test('una cabecera de puerto aporta recursos con su propia fecha y bloquea otra ciudad',async t=>{
  const {c}=open(t);
  const report={cityId:'10321',activeCityId:'10321',cells:[
    {icon:'wood',stock:'800',observedAt:stamp(4)},{icon:'glass',stock:'20',observedAt:stamp(1)}]};
  assert.equal((await use(c,{view:'port:10321',report})).inserted,2);
  assert.equal(c.brief({...query,validFrom:stamp(2)}).caducados,1);
  await assert.rejects(use(c,{view:'port:32010',report}));
  assert.throws(()=>c.capture({view:'port:000',revision:'x'},()=>{}));
});
test('lectura selectiva con presupuesto cero reutiliza la vista abierta y se detiene si ya está cubierta',async t=>{
  const {c}=open(t);
  let calls=0;
  const inspect=()=>{calls++;return page()};
  const options={...query,budget:0};
  const reply=await c.collectVisible(options,signal.revision,inspect);
  assert.equal(reply.vigentes,5);
  assert.equal(reply.sinCubrir,8);
  assert.equal(reply.lectura,'saved');
  await c.collectVisible(options,signal.revision,inspect);
  await c.collectVisible({...options,open:null},signal.revision,inspect);
  assert.equal(calls,1);
});
test('el lote compacto conserva la identidad, las fechas, el tránsito, los guiones y los ceros',()=>{
  const reports=[wine,wood];
  const packed=packMaterials(account,reports);
  const out=unpackMaterials(account,JSON.parse(JSON.stringify(packed)));
  assert.equal(out[0].rows[1][1],0);
  assert.equal(out[0].rows[1][2],null);
  assert.equal(out[1].rows[0][1],500);
  assert.equal(out[0].exact,null);
  assert.equal(out[0].transit,50);
  for (const [i,r] of reports.entries()) {
    const context={...scope,...account,requested:i?'wood':'wine',switched:false,settled:true,captureId:'ab',
      observedAt:stamp(4+i),recordedAt:stamp(5)};
    const normal=rep=>visibleMaterialPage(rep,context).cities.sort((a,b)=>a.id.localeCompare(b.id));
    assert.deepEqual(normal(out[i]),normal(r));
  }
});
test('los lotes truncados, de otra cuenta, con totales incoherentes o ciudades repetidas se rechazan',()=>{
  const good=packMaterials(account,[wine]);
  for(const change of [p=>p.v++,p=>p.scope[0]='otra',p=>p.ids.reverse().pop(),p=>p.frames[0][4].pop(),
    p=>p.frames[0][2]++,p=>p.frames[0][5][1]=-10,p=>p.frames[0][3]=null]){
    const p=structuredClone(good);
    change(p);
    assert.throws(()=>unpackMaterials(account,p));
  }
  for(const patch of [{rows:[wine.rows[1],wine.rows[1]]},{transit:null},{label:'oro'},{total:'1M'}])
    assert.throws(()=>packMaterials(account,[{...wine,...patch}]));
});
test('el lote retiene la abreviatura y el control exacto para verificar después',()=>{
  const large={...wine,rows:[['10321','1000000','100/h','60/h'],wine.rows[1]],total:'1,00M',exact:'1000050'};
  const [unpacked]=unpackMaterials(account,packMaterials(account,[large]));
  assert.equal(unpacked.total,'1,00M');
  assert.equal(unpacked.exact,1000050);
  const ctx={...account,cityIds:scope.cityIds,captureId:'x',requested:'wine',settled:true,switched:false,
    observedAt:stamp(4),recordedAt:stamp(4)};
  assert.throws(()=>visibleMaterialPage({...unpacked,total:'2,00M'},ctx));
});
test('el desglose solicitado devuelve únicamente la columna o la ciudad elegida',async t=>{
  const {c}=open(t);
  await use(c);
  const {snapshot}=c.inspect(query);
  assert.deepEqual(stockBrief(snapshot,'wine'),{recurso:'Vino',observado:stamp(4),
    saldos:{10321:1000,32010:0}});
  assert.deepEqual(stockBrief(snapshot,'wine',{cityId:'32010'}).saldos,{32010:0});
  assert.equal(stockBrief(snapshot,'wood').saldos['10321'],'missing');
  assert.throws(()=>stockBrief(snapshot,'oro'));
  assert.throws(()=>stockBrief(snapshot,'wine',{cityId:'otra'}));
  assert.deepEqual(stockBrief(snapshot,'wine',{previous:snapshot}).cambios,{});
  assert.equal(stockBrief(snapshot,'wood',{previous:snapshot}).sinSaldoVigente,2);
});
test('cien lotes con cinco filtros, orden variable y ceros mantienen la identidad de cada valor',()=>{
  const cityIds=Array.from({length:9},(_,i)=>String(500001+i));
  const materials=[['wood','Madera'],['wine','Vino'],['marble','Mármol'],['crystal','Cristal'],['sulfur','Azufre']];
  let seed=8127;
  const next=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0);
  for(let n=0;n<100;n++){
    const reports=materials.map(([r,label],i)=>{
      const rows=cityIds.map((id,j)=>[id,String(j%3===0?0:next()%90000),j%2?'0/h':'-',
        ...(r==='wine'?[String(next()%501)+'/h']:[])]);
      for(let j=rows.length-1;j>0;j--){
        const k=next()%(j+1);
        [rows[k],rows[j]]=[rows[j],rows[k]];
      }
      const transit=String(next()%500);
      return {label,clock:clock(i),rows,transit,total:String(rows.reduce((s,row)=>s+Number(row[1]),Number(transit)))};
    });
    const decoded=unpackMaterials(account,JSON.parse(JSON.stringify(packMaterials(account,reports))));
    for (const [j,rep] of decoded.entries()){
      const ctx={...account,cityIds,captureId:'c-'+n+'-'+j,requested:materials[j][0],settled:true,
        observedAt:stamp(j),recordedAt:stamp(j),switched:false};
      const cells=report=>visibleMaterialPage(report,ctx).cities.sort((a,b)=>a.id.localeCompare(b.id));
      assert.deepEqual(cells(rep),cells(reports[j]));
    }
  }
});
test('los saldos de diferentes instantes conservan su hora y los cambios excluyen las demás ciudades',async t=>{
  const {c}=open(t);
  await use(c);
  const previous=c.inspect({...query,knownAt:stamp(4)}).snapshot;
  const report={cityId:'32010',activeCityId:'32010',cells:[{icon:'wine',stock:'48',observedAt:stamp(8)}]};
  await use(c,{view:'city:32010',recordedAt:stamp(8),observedAt:stamp(8),report});
  const fresh=c.inspect({...query,validFrom:stamp(5)}).snapshot;
  const {saldos}=stockBrief(fresh,'wine');
  assert.deepEqual(saldos['10321'],{dato:'stale',observado:stamp(4)});
  assert.deepEqual(saldos['32010'],{dato:48,observado:stamp(8)});
  assert.deepEqual(stockBrief(c.inspect(query).snapshot,'wine',{previous}).cambios,{32010:[0,48]});
});
