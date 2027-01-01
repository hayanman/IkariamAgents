import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sqliteAdapter} from './managed-db.mjs';
import {createOffline,openOffline} from '../src/offline-session.mjs';
import {wineExample} from '../examples/operation-query.mjs';
import {supplyCases} from '../examples/supply-cases.mjs';
import {supplyClock as at,supplyStore} from '../src/supply-store.mjs';
import {wineOutlook,compareSupply} from '../src/supply-comparison.mjs';
import {supplyService,supplyTools} from '../src/supply-service.mjs';

const [sample]=supplyCases();
const all=db=>db.raw.prepare('SELECT * FROM h44_captures ORDER BY position').all();
function setup(t) {
  const db=sqliteAdapter();
  db.raw.exec(readFileSync(new URL('../src/supply.sql',import.meta.url),'utf8'));
  t.after(()=>db.close());
  const store=supplyStore(db);
  const add=async(...cases)=>store.record(cases);
  const one=async(input={})=>(await add({...sample,...input}))[0];
  const compare=args=>supplyService(db,'comparar_envios',args);
  const coverage=args=>supplyService(db,'consultar_cobertura',args);
  return {db,store,add,one,compare,coverage};
}

test('P13 · la captura conserva campos, horas, procedencia, versión y un único recibo',async t=>{
  const {db,one,add,store}=setup(t);
  const receipt=await one({edadMin:{vinoB:5}});
  assert.deepEqual(receipt.campos.vinoB,{valor:240,unidad:'vino',fuente:'ensayo',
    observado:at(-300),registrado:at(0),vence:at(1500)});
  assert.equal(receipt.version,1);
  assert.ok(Number.isFinite(Date.parse(receipt.guardadaUTC)));
  const copy={edadMin:{vinoB:5},...Object.fromEntries(Object.entries(sample).reverse())};
  assert.deepEqual(await add(copy,copy),[receipt]);
  assert.deepEqual(await store.read('ultima'),[receipt]);
  assert.equal(all(db).length,1);
});
test('P13 · un conflicto en la última entrada revierte todo y conserva el último corte',async t=>{
  const {db,add,store,compare}=setup(t);
  await add(sample);
  const before=all(db),prior=await compare({captura:'ultima'});
  await assert.rejects(add({...sample,captura:'uno'},{...sample,captura:'dos'},{...sample,consumoB:61}),
    /colision_de_captura/);
  assert.deepEqual(all(db),before);
  assert.deepEqual(await compare({captura:'ultima'}),prior);
  await assert.rejects(store.read('dos'),/captura_no_disponible/);
  assert.equal(db.raw.prepare('SELECT count(*) n FROM h44_checks').get().n,0);
});
test('P13 · dos claves incompatibles en un lote nuevo tampoco dejan una fila',async t=>{
  const {db,add}=setup(t);
  await assert.rejects(add(sample,{...sample,origen:'C'}),/colision_de_captura/);
  assert.deepEqual(all(db),[]);
});
test('P13 · autorización también en la repetición, sin acceso a otras cuentas o funciones',async t=>{
  const {db}=setup(t);
  const write=allowed=>supplyService(db,'registrar_lectura',{lote:[sample]},allowed);
  await assert.rejects(write(false),/acceso_denegado/);
  assert.deepEqual(all(db),[]);
  assert.equal((await write(true)).recibos.length,1);
  await assert.rejects(write(false),/acceso_denegado/);
  for(const name of ['reservar','registrar_envio','consultar_cobertura'])
    await assert.rejects(supplyService(db,name,{cuenta:'ajena'},true),/entrada_invalida/);
  assert.deepEqual(supplyTools.map(t=>t.annotations.readOnlyHint),[false,true,true]);
});
test('P13 · rechaza valores incoherentes, fechas impuestas y lotes inválidos antes de escribir',async t=>{
  const {db,add,one}=setup(t);
  for(const v of [{captura:'ultima'},{captura:null},{captura:'<vacío>'},{vinoB:-1},{depositoB:239},
    {origen:'B'},{edadMin:{vinoB:1441}},{edadMin:{otra:1}},{produccionB:Infinity},{consumoB:null},
    {consumoB:1e-7},{porBarco:0},{extra:1},{venceExtraMin:5},{mercantes:1.5},{pendientes:1},
    {observado:at(200)},{registrada:at(30)},{mundo:'externo'},{vinoB:'2'}])
    await assert.rejects(one(v),/entrada_invalida|deposito_incoherente/);
  await assert.rejects(add(),/entrada_invalida/);
  await assert.rejects(add(...supplyCases()),/entrada_invalida/);
  assert.deepEqual(all(db),[]);
});
test('P13 · una captura alterada no produce cobertura',async t=>{
  const {db,one,coverage}=setup(t);await one();
  db.raw.exec("UPDATE h44_captures SET digest='invalido'");
  await assert.rejects(coverage({}),/captura_no_verificada/);
});

test('P14 · consulta sin ruta, consumo no observado y consumo observado de cero',async t=>{
  const {add,coverage,compare}=setup(t);
  const [a,b]=await add({captura:'sin',vinoB:240},{captura:'cero',vinoB:240,consumoB:0});
  assert.equal(a.campos.consumoB,null);
  assert.equal(a.campos.produccionB.fuente,'supuesto');
  assert.match(a.dudas[0],/consumo/);
  const missing=await coverage({captura:'sin'}),zero=wineOutlook(b);
  assert.deepEqual([missing.estado,missing.consumo,missing.segundos],['revisar',null,null]);
  assert.deepEqual([zero.estado,zero.consumo,zero.segundos],['sin_descenso',0,null]);
  assert.deepEqual((await compare({captura:'sin'})).alternativas,[]);
  assert.deepEqual((await compare({captura:'cero'})).alternativas.map(x=>x.carga),[0,0,0]);
});
test('P14 · previsión nueva mantenida aparte, lectura caducada sin plazo fiable',async t=>{
  const {add,coverage}=setup(t);await add(supplyCases()[3]);
  const c=await coverage({captura:'caducada'});
  assert.equal(c.prevision.valor,209);
  assert.ok(c.prevision.calculada>c.observacion.observado);
  assert.equal(c.observacion.valor,240);
  assert.equal(c.agotamiento,null);
  assert.deepEqual(c.revisar,['vinoB']);
  assert.match(c.motivo,/caducada/);
});
test('P14 · se conserva el saldo observado, se incluye su edad una vez y se vence en el límite',async t=>{
  const {one}=setup(t);
  const r=await one({edadMin:{vinoB:4},previsionB:600});
  const c=wineOutlook(r,25);
  assert.deepEqual([c.observacion.valor,c.estimado,c.agotamiento,c.revisarAntesDe],[240,211,at(14160),at(1560)]);
  assert.deepEqual(wineOutlook(r,26).revisar,['vinoB']);
});
test('P14 · un dato de origen caducado bloquea el viaje, la autonomía de B sigue disponible',async t=>{
  const {one,compare,coverage}=setup(t);
  await one({edadMin:{vinoOrigen:31}});
  assert.deepEqual((await compare({})).revisar,['vinoOrigen']);
  assert.equal((await coverage({})).segundos,14400);
  assert.equal((await coverage({avanceMin:29})).segundos,12660);
  assert.equal((await coverage({avanceMin:30})).estado,'revisar');
});
test('P14 · un traslado incierto requiere aclaración previa y conserva la lectura',async t=>{
  const {one,compare}=setup(t);
  const r=await one({pendientes:true});
  assert.equal(wineOutlook(r).observacion.valor,240);
  assert.deepEqual(wineOutlook(r).revisar,['traslados']);
  assert.deepEqual((await compare({})).alternativas,[]);
});
test('P14 · una producción suficiente evita el descenso y una tasa fraccionaria redondea la carga hacia arriba',async t=>{
  const {one}=setup(t);
  assert.equal(wineOutlook(await one({produccionB:60})).estado,'sin_descenso');
  const r=await one({captura:'decimal',consumoB:60.000001});
  const [a,,late]=(await compareSupply(r,{esperaMin:120})).alternativas;
  assert.equal(a.carga,241);
  assert.ok(late.interrupcionSegundos>0&&late.interrupcionSegundos<1);
});

test('P15 · tres alternativas a las nueve, sin escrituras ni una reserva',async t=>{
  const {db,one,compare}=setup(t);await one();
  const before=all(db),count=db.raw.prepare('SELECT total_changes() n').get().n;
  const plan=await compare({});
  assert.equal(plan.soloSimulacion,true);
  assert.deepEqual(plan.madrid,{evaluada:'01/03/2026 · 09:00:00',agotamiento:'01/03/2026 · 13:00:00',
    renovar:'01/03/2026 · 09:30:00',alternativas:plan.alternativas.map((x,i)=>({
      opcion:x.opcion,salida:'01/03/2026 · '+(i===2?'12':'09')+':00:00',
      llegada:'01/03/2026 · '+(i===2?'14':'11')+':00:00',hasta:'01/03/2026 · '+(i===1?'19':'17')+':00:00'}))});
  const [a,b,c]=plan.alternativas;
  assert.deepEqual([a.carga,a.antes,a.despues,a.restoOrigen,a.mercantes],[240,120,360,760,1]);
  assert.deepEqual([b.carga,b.antes,b.despues,b.restoOrigen,b.mercantes],[360,120,480,640,1]);
  assert.deepEqual([c.esperaMin,c.viajeMin,c.hipotesis,c.renovarAntesDeSalir],[180,120,true,true]);
  assert.deepEqual([c.carga,c.interrupcionSegundos,c.interrupcionDesde,c.interrupcionHasta],[null,3600,at(14400),at(18000)]);
  assert.equal(new Set(plan.alternativas.map(x=>x.id)).size,3);
  assert.deepEqual(await compare({}),plan);
  assert.equal(db.raw.prepare('SELECT total_changes() n').get().n,count);
  assert.deepEqual(all(db),before);
});
test('P15 · 24 combinaciones de horario y objetivo coinciden con la sesión H3',async t=>{
  const {one}=setup(t);const r=await one();
  const dir=mkdtempSync(join(tmpdir(),'supply-'));
  const {scope,rules,page}=wineExample('coverage');
  const s=openOffline(createOffline(join(dir,'h3.sqlite'),scope,rules),scope);
  t.after(()=>{s.close();rmSync(dir,{recursive:true,force:true});});
  s.capture(page);
  const old=s.exportCut();
  for(const viajeMin of [30,120,240,241])for(const horas of [3,8]) {
    const out=await compareSupply(r,{horas,viajeMin});
    for(const a of out.alternativas) {
      // H3 conoce el tiempo total hasta la llegada, H4.4 conserva también la salida.
      const prior=s.simulate({kind:'coverage',originId:'A',destinationId:'B',knownAt:at(0),
        travelSeconds:60*(a.esperaMin+viajeMin),horizonSeconds:3600*horas,
        reference:a.referencia==='ahora'?'now':'arrival'});
      assert.deepEqual([a.carga,a.antes,a.llegada,a.hasta],[prior.recommendedUnits,prior.beforeArrival,prior.arriveAt,prior.until]);
      assert.equal(a.necesaria??a.carga,prior.minimumUnits);
      assert.equal(a.interrupcionSegundos,prior.gapSeconds);
      assert.deepEqual(a.limites,{origen:prior.limits.available,deposito:prior.limits.room,flota:prior.limits.capacity});
    }
  }
  assert.deepEqual(s.exportCut(),old);
  assert.deepEqual(s.review(at(0)).commitments,[]);
});
test('P15 · el minuto de diferencia y el instante de renovar son explícitos',async t=>{
  const {one}=setup(t);const r=await one();
  const late=async esperaMin=>(await compareSupply(r,{esperaMin})).alternativas[2];
  assert.equal((await late(29)).renovarAntesDeSalir,false);
  assert.equal((await late(30)).renovarAntesDeSalir,true);
  assert.equal((await late(120)).carga,240);
  assert.equal((await late(121)).interrupcionSegundos,60);
  assert.equal((await late(0)).hipotesis,false);
  assert.equal((await compareSupply(r,{horas:3})).alternativas[2].estado,'cubierto');
});
test('P15 · esperar y navegar hasta la misma hora son decisiones distintas',async t=>{
  const {one}=setup(t);const r=await one();
  const a=(await compareSupply(r,{viajeMin:120,esperaMin:60})).alternativas[2];
  const b=(await compareSupply(r,{viajeMin:150,esperaMin:30})).alternativas[2];
  assert.equal(a.llegada,b.llegada);assert.equal(a.carga,b.carga);
  assert.notEqual(a.salida,b.salida);assert.notEqual(a.id,b.id);
});
test('P15 · cada consulta admite solo sus parámetros y su rango',async t=>{
  const {one,compare,coverage}=setup(t);await one();
  for(const bad of [{horas:0},{viajeMin:0},{avanceMin:0.1},{esperaMin:1441},{anterior:null},
    {esperaMin:-1},{captura:null},{avanceMin:'1'},{esperaMin:null},{ahora:at(60)}])
    await assert.rejects(compare(bad),/entrada_invalida/);
  await assert.rejects(coverage({viajeMin:5}),/entrada_invalida/);
});
test('P16 · otra ciudad en la misma parcela genera alternativas nuevas aunque la carga coincida',async t=>{
  const {add,compare}=setup(t);await add(sample,supplyCases()[4]);
  const a=await compare({}),b=await compare({captura:'otro-origen',anterior:'inicial'});
  assert.equal(b.parcela,a.parcela);assert.equal(b.revision.anterior,a.corte);
  assert.equal(b.revision.invalidada,true);
  assert.deepEqual(b.revision.cambios,[{dato:'Ciudad de origen',antes:'A',ahora:'C'}]);
  assert.equal(b.alternativas[0].carga,a.alternativas[0].carga);
  assert.notEqual(b.alternativas[0].id,a.alternativas[0].id);
  assert.equal((await compare({anterior:'inicial'})).revision.invalidada,false);
});
test('P16 · un depósito con 300 huecos admite 240 pero no 360',async t=>{
  const {add,compare}=setup(t);await add(sample,supplyCases()[5]);
  const p=await compare({captura:'deposito',anterior:'inicial'});
  assert.deepEqual(p.revision.cambios,[{dato:'Capacidad del depósito de B',antes:640,ahora:540}]);
  const [a,b]=p.alternativas;
  assert.equal(a.carga,240);
  assert.deepEqual([b.estado,b.necesaria,b.carga,b.limites.deposito,b.faltaPor],['insuficiente',360,null,300,['deposito']]);
});
test('P16 · la flota temporal vence incluso si se aplaza la salida',async t=>{
  const {add,compare}=setup(t);await add(supplyCases()[6]);
  const ask=(avanceMin,esperaMin=10)=>compare({captura:'bono',anterior:'bono',avanceMin,esperaMin});
  const a=await ask(0),b=await ask(10);
  assert.equal(a.primeraCaducidad,at(600));assert.equal(a.alternativas[0].carga,240);
  assert.equal((await ask(0,9)).alternativas[2].carga,240);
  assert.deepEqual(a.alternativas[2].faltaPor,['flota']);
  assert.equal((await ask(9)).alternativas[0].carga,249);
  assert.deepEqual(b.alternativas[0].faltaPor,['flota']);
  assert.equal(b.alternativas[0].limites.flota,0);
  assert.ok(b.revision.cambios.some(c=>c.dato.includes('caducada')));
  assert.equal(b.revision.anterior,a.corte);
  assert.equal(b.revision.invalidada,true);
});
test('P16 · la lectura nueva recalcula, conserva la anterior y fija el enlace incluso al pedir la última',async t=>{
  const {add,one,compare}=setup(t);await one();
  const first=await compare({captura:'ultima'});
  await add(supplyCases()[8]);
  const p=await compare({captura:'ultima',anterior:'inicial'});
  assert.equal(p.captura,'renovada');assert.equal(p.alternativas[0].carga,241);
  assert.equal(p.primeraCaducidad,at(1680));
  assert.equal(p.revision.invalidada,true);assert.equal(first.rutaDetalle,'/vino?captura=inicial');
  assert.equal(p.rutaDetalle,'/vino?captura=renovada&anterior=inicial');
  assert.deepEqual(await compare({captura:'inicial'}),first);
});
test('P16 · se protegen el mínimo del origen y la capacidad completa de los mercantes',async t=>{
  const {one}=setup(t);
  const r=await one({minimoOrigen:800,mercantes:2,porBarco:110});
  const [a]=(await compareSupply(r)).alternativas;
  assert.deepEqual(a.faltaPor,['origen','flota']);assert.equal(a.carga,null);
  assert.deepEqual(a.limites,{origen:200,flota:220,deposito:400});
});
