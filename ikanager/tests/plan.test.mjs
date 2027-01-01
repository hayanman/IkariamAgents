import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {sqliteAdapter} from './managed-db.mjs';
import {supplyCases} from '../examples/supply-cases.mjs';
import {supplyStore,supplyClock as at} from '../src/supply-store.mjs';
import {compareSupply} from '../src/supply-comparison.mjs';
import {planService} from '../src/plan-store.mjs';
import {planCases} from '../examples/plan-cases.mjs';
import {planTools} from '../src/plan-tools.mjs';
import {setup as oldRound} from '../examples/offline-priority.mjs';
import {openOffline} from '../src/offline-session.mjs';

const actor={user:'ensayo-1'};
async function fixture(t,persistent=false){
  const dir=persistent?mkdtempSync(join(tmpdir(),'plans-')):null;
  const path=dir?join(dir,'plan.sqlite'):':memory:';
  const db=sqliteAdapter(path);
  t.after(()=>{if(db.raw.isOpen)db.close();if(dir)rmSync(dir,{recursive:true,force:true});});
  for(const name of ['supply','plan'])db.raw.exec(readFileSync(new URL('../src/'+name+'.sql',import.meta.url),'utf8'));
  const [first,...rest]=supplyCases();
  const [r]=await supplyStore(db).record([first]);
  await supplyStore(db).record(rest);
  const c=await compareSupply(r),cases=planCases(c.alternativas[0].id);
  const call=(name,args,who=actor)=>planService(db,name,args,who);
  const command=(name,i=0)=>cases[name][i];
  const send=(name,i=0,extra={},who=actor)=>call(command(name,i).nombre,
    {...command(name,i).argumentos,plan:name,...extra},who);
  const run=async(name,count=cases[name].length)=>{
    let v;
    for(let i=0;i<count;i++)v=await send(name,i);
    return v;
  };
  const read=(plan,extra={},who=actor)=>call('consultar_plan',{plan,...extra},who);
  const count=()=>db.raw.prepare('SELECT count(*) n FROM h45_steps').get().n;
  return {db,call,read,run,command,send,cases,count,c,path};
}
const held={carga:240,huecos:240,mercantes:1};
const empty={carga:0,huecos:0,mercantes:0};
const status=v=>v.viajes[0].estado;

test('P17 · la alternativa inicial se vuelve a calcular, reserva una vez y conserva el saldo observado',async t=>{
  const {db,run,read,count,send}=await fixture(t);
  const stock=()=>db.raw.prepare('SELECT * FROM h44_captures ORDER BY position').all();
  const before=stock(),first=await run('reserva'),r=first.saldos[0];
  assert.deepEqual([r.observado,r.minimo,r.asignable,r.espacioLibre,first.flota.libresAsignables],[1000,600,160,160,0]);
  assert.deepEqual(first.viajes[0].protegido,held);
  assert.deepEqual([first.salidas,first.entregas,first.avisos.length,first.pruebas.length],[0,0,0,0]);
  assert.deepEqual(await run('reserva'),first);
  assert.deepEqual(await read('reserva',{version:1}),first);
  await assert.rejects(send('reserva',0,{clave:'otra',version:1}),/plan_iniciado/);
  assert.equal(count(),1);
  assert.deepEqual(stock(),before);
});
test('P17 · al reabrir el archivo persisten recibo y fecha incluso después de una declaración',async t=>{
  const {path,db,send}=await fixture(t,true);
  const a=await send('aviso');
  await send('aviso',1);db.close();
  const fresh=sqliteAdapter(path,false);t.after(()=>fresh.close());
  assert.deepEqual(await planService(fresh,'consultar_plan',{plan:'aviso',version:1},actor),a);
});
test('P17 · dos solicitudes concurrentes idénticas recuperan un único recibo',async t=>{
  const {run,count}=await fixture(t);
  const [a,b]=await Promise.all([run('reserva'),run('reserva')]);
  assert.deepEqual(a,b);assert.equal(count(),1);
});
test('P17 · dos cambios distintos sobre la misma versión no se pisan',async t=>{
  const {send,count}=await fixture(t);
  const results=await Promise.allSettled([send('paz'),send('guerra',0,{plan:'paz',clave:'otra'})]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.message,'version_desactualizada');
  assert.equal(count(),1);
});
test('P17 · una escritura interrumpida antes de actualizar la cabecera revierte el lote',async t=>{
  const {db,run,count}=await fixture(t);
  db.raw.exec("CREATE TRIGGER stop BEFORE INSERT ON h45_heads BEGIN SELECT RAISE(ABORT,'fallo simulado'); END");
  await assert.rejects(run('paz'),/fallo simulado/);
  assert.equal(count(),0);
});
test('P17 · identidad aislada incluso al recuperar recibos y al escribir con el mismo alias',async t=>{
  const {read,send,run}=await fixture(t);
  const a=await run('reserva');
  await assert.rejects(read('reserva',{},{}),/acceso_denegado/);
  await assert.rejects(read('reserva',{},{service:true}),/acceso_denegado/);
  await assert.rejects(read('reserva',{},{user:'b'}),/plan_no_disponible/);
  await assert.rejects(send('reserva',0,{plan:'demo-uno'}),/acceso_denegado/);
  const b=await send('reserva',0,{},{user:'b'});
  assert.notEqual(a.recibo,b.recibo);assert.deepEqual(a.saldos,b.saldos);
  assert.deepEqual(planTools.map(v=>v.annotations.readOnlyHint),[true,false,false,false]);
});
test('P17 · falla si cambia la ciudad, el horizonte o el identificador, y si la salida es hipotética',async t=>{
  const {c,send,count}=await fixture(t);
  for(const args of [{captura:'otro-origen'},{horas:9},{propuesta:'otra'},{propuesta:c.alternativas[2].id},
    {segundo:60},{captura:'deposito'},{captura:'caducada'},{captura:'bono'}])
    await assert.rejects(send('reserva',0,args),/recalcular/);
  assert.equal(count(),0);
  assert.equal((await send('reserva',0,{propuesta:c.alternativas[1].id})).saldos[0].asignable,40);
});
test('P17 · se rechazan argumentos de otra cuenta, contenidos incompatibles y cambios de una misma clave',async t=>{
  const {send,run,read}=await fixture(t);
  const a=await run('reserva');
  for(const input of [{user:'otro'},{plan:'<tag>'},{version:-1},{captura:'ultima'},{segundo:1.2},{clave:' '},{modo:'paz'}])
    await assert.rejects(send('reserva',0,input),/entrada_invalida/);
  await assert.rejects(send('reserva',0,{horas:7}),/clave_reutilizada/);
  await assert.rejects(read('reserva',{version:2}),/plan_no_disponible/);
  assert.deepEqual(await read('reserva'),a);
});
test('P17 · la reserva sin aviso caduca al segundo exacto y la consulta conserva el diario',async t=>{
  const {run,read,db}=await fixture(t);
  const a=await run('reserva'),writes=()=>db.raw.prepare('SELECT total_changes() n').get().n;
  const before=writes();
  assert.equal(status(await read('reserva',{segundo:59})),'reservada');
  const end=await read('reserva',{segundo:60});
  assert.equal(status(end),'vencida');assert.equal(end.saldos[0].asignable,400);
  assert.equal(end.flota.libresAsignables,1);assert.equal(end.recibo,a.recibo);
  assert.notEqual(end.rutaDetalle,a.rutaDetalle);
  assert.equal(writes(),before);
});
test('P17 · no se consulta un plan con una cabecera o un paso alterado',async t=>{
  const {db,read,run}=await fixture(t);
  await run('aviso');db.raw.exec("UPDATE h45_steps SET body='{}' WHERE seq=1");
  await assert.rejects(read('aviso'),/diario_incoherente/);
  await run('paz');
  assert.throws(()=>db.raw.exec("UPDATE h45_heads SET seq=2 WHERE plan='paz'"),/FOREIGN KEY/);
  db.raw.exec("UPDATE h45_heads SET digest='invalida' WHERE plan='paz'");
  await assert.rejects(read('paz'),/diario_incoherente/);
});

test('P18 · paz, prioridades intercambiadas, guerra y ambos órdenes de presentación',async t=>{
  const {run}=await fixture(t);
  const a=await run('paz'),b=await run('inverso'),g=await run('guerra');
  assert.deepEqual(a.decisiones,b.decisiones);
  assert.deepEqual(g.decisiones,(await run('guerra-inversa')).decisiones);
  for(const [v,id,left] of [[a,'Taberna',100],[g,'Ejercito',150],[await run('prioridades'),'Ejercito',150]]){
    assert.equal(v.viajes[0].operacion,id);assert.equal(v.saldos[0].asignable,left);
    assert.equal(v.viajes[1].estado,'aplazada');
    assert.deepEqual(v.viajes[1].protegido,empty);
  }
  assert.equal(g.viajes[0].prioridadEfectiva,100);
});
test('P18 · contraste de las adjudicaciones con las rondas locales de H3.4',async t=>{
  const {run}=await fixture(t);
  for(const [mode,pri,name] of [['peace',[90,40],'paz'],['war',[90,40],'guerra'],['peace',[40,90],'prioridades']]){
    const dir=mkdtempSync(join(tmpdir(),'old-round-'));
    const st=oldRound(dir,{stock:400,loads:[300,250],priorities:pri,kinds:['tavern','military'],mode,ships:1});
    const old=openOffline(st.ref,st.scope);
    try{
      for(const r of st.requests.toReversed())old.reserve(r);
      const v=await run(name);
      const summary=old.review(st.at(2));
      assert.equal(summary.balances.find(x=>x.cityId==='A').available,v.saldos[0].asignable);
      const winner=summary.operations.find(x=>x.status==='reserved');
      assert.equal(winner.cargo.wine,v.viajes[0].cantidad);
      assert.equal(winner.priority,v.viajes[0].prioridadEfectiva);
      assert.equal(summary.fleet.availableShips,v.flota.libresAsignables);
    }finally{old.close();rmSync(dir,{recursive:true,force:true});}
  }
});
test('P18 · la mayor prioridad inviable no consume nada y el desempate usa identidad estable',async t=>{
  const {send,cases}=await fixture(t);
  const [a,b]=cases.paz[0].argumentos.solicitudes;
  const v=await send('paz',0,{solicitudes:[{...a,cantidad:401},b]});
  assert.equal(v.viajes[0].estado,'aplazada');assert.equal(v.viajes[1].estado,'reservada');
  const first=await send('inverso',0,{solicitudes:[a,{...b,prioridad:90}]});
  assert.equal(first.viajes[0].operacion,'Ejercito');
  await assert.rejects(send('guerra',0,{solicitudes:[a,a]}),/operacion_repetida/);
});
test('P18 · la aplazada solo se reconsidera tras revalidación expresa y mantiene el recibo previo',async t=>{
  const {send,read}=await fixture(t);
  const a=await send('revalidada');
  const initial=await read('revalidada',{segundo:60});
  assert.deepEqual(initial.viajes.map(v=>v.estado),['vencida','aplazada']);
  const b=await send('revalidada',1);
  assert.equal(b.viajes[1].operacion,a.viajes[1].operacion);
  assert.equal(b.viajes[1].estado,'reservada');assert.equal(b.saldos[0].asignable,150);
  assert.deepEqual(await read('revalidada',{version:1}),a);
  await assert.rejects(send('revalidada',1,{clave:'c',version:2}),/no_aplazada/);
});
test('P18 · la revalidación respeta las reservas firmes y el límite de vigencia',async t=>{
  const {send,read}=await fixture(t);
  await send('revalidada');
  const b=await send('revalidada',1,{segundo:59});
  assert.deepEqual(b.viajes.map(v=>v.estado),['reservada','aplazada']);
  await assert.rejects(send('revalidada',1,{clave:'c',version:2,segundo:1800}),/lectura_caducada/);
  assert.deepEqual(await read('revalidada'),b);
});

test('P19 · el aviso manual se registra una sola vez, separado de los hechos físicos',async t=>{
  const {send,read,count,run}=await fixture(t);
  const a=await run('aviso');
  assert.deepEqual(await send('aviso',1),a);assert.equal(count(),2);
  assert.deepEqual(a.avisos,[{clave:'aviso1',fuente:'declaracion_manual',autor:'titular',
    registrada:at(5),operacion:'Vino-1',fueraDePlazo:false}]);
  assert.deepEqual([a.salidas,a.entregas,a.pruebas.length,a.viajes[0].debito],[0,0,0,0]);
  assert.deepEqual((await read('aviso',{segundo:1800})).viajes[0].protegido,held);
  await assert.rejects(send('aviso',1,{clave:'otro',version:2}),/aviso_incompatible/);
});
test('P19 · un aviso sin identificar bloquea la disponibilidad y se vincula de forma explícita',async t=>{
  const {send,read,run}=await fixture(t);
  const before=await run('duda');
  assert.equal(before.avisos[0].operacion,null);assert.equal(before.viajes[0].aviso,null);
  assert.match(before.alertas[0],/Identificar/);
  const late=await read('duda',{segundo:90});
  assert.equal(late.saldos[0].asignable,0);
  assert.deepEqual(late.viajes[0].protegido,held);
  const linked=await send('duda',1,{clave:'asociar',operacion:'Vino-1',aviso:'aviso1',version:2,segundo:91});
  assert.deepEqual([linked.avisos.length,linked.avisos[0].registrada,linked.avisos[0].vinculadaEn],[1,at(5),at(91)]);
  assert.equal(linked.entregas,0);assert.equal(linked.saldos[0].asignable,160);
  assert.deepEqual(await read('duda',{version:2}),before);
});
test('P19 · un aviso sin plan anterior no inventa cantidades ni movimientos',async t=>{
  const {send}=await fixture(t);
  const v=await send('duda',1,{version:0});
  assert.equal(v.viajes.length,0);assert.equal(v.saldos[0].asignable,0);
  assert.deepEqual([v.salidas,v.entregas,v.flota.libresAsignables],[0,0,0]);
});
test('P19 · el aviso tardío queda protegido y se señala el vencimiento',async t=>{
  const {send}=await fixture(t);await send('aviso');
  const v=await send('aviso',1,{segundo:60});
  assert.equal(v.avisos[0].fueraDePlazo,true);assert.match(v.alertas[0],/fuera de plazo/);
  assert.deepEqual(v.viajes[0].protegido,held);
});
test('P20 · el barco libre no demuestra que saliera o llegara la mercancía',async t=>{
  const {run}=await fixture(t);const v=await run('barco');
  assert.deepEqual(v.viajes[0].protegido,{...held,mercantes:0});
  assert.deepEqual([v.flota.libresAsignables,v.salidas,v.entregas,v.viajes[0].debito],[1,0,0,0]);
});
test('P20 · dos fuentes y duplicados del mismo movimiento producen un único débito e ingreso',async t=>{
  const {send,read,run}=await fixture(t);
  const v=await run('recibido'),prior=await read('recibido',{version:3});
  assert.equal(status(prior),'en_transito');assert.equal(prior.entregas,0);
  assert.equal(prior.salidas,1);assert.equal(prior.pruebas.length,3);
  assert.deepEqual([v.nuevas,v.repetidas,v.pruebas.length],[2,1,5]);
  assert.deepEqual([v.salidas,v.entregas,v.saldos[0].debitado,v.saldos[0].recibido],[1,1,240,240]);
  assert.equal(v.flota.porConfirmar,1);assert.equal(v.viajes[0].libreAcreditado,false);
  assert.deepEqual(v.viajes[0].protegido,empty);
  assert.deepEqual(await send('recibido',3),v);
  const duplicate=await send('recibido',3,{clave:'otra',version:4});
  assert.deepEqual(duplicate.saldos,v.saldos);assert.equal(duplicate.nuevas,0);
  assert.deepEqual(await read('recibido',{version:3}),prior);
});
test('P20 · recepción sin vínculo, vínculo posterior y débito tardío sin gasto doble',async t=>{
  const {send,cases,run}=await fixture(t);
  const [rec]=cases.recibido[3].argumentos.pruebas;
  const [link]=cases.recibido[2].argumentos.pruebas;
  await run('recibido',2);
  const orphan=await send('recibido',2,{pruebas:[rec],segundo:7220});
  assert.equal(orphan.entregas,0);assert.equal(orphan.saldos[0].debitado,0);
  const linked=await send('recibido',3,{pruebas:[link]});
  assert.deepEqual([linked.salidas,linked.entregas,linked.saldos[0].debitado],[0,1,240]);
  const debit={...rec,tipo:'debito',fuente:'puerto',id:'d',ocurrida:6};
  const next=await send('recibido',3,{clave:'otra',version:4,pruebas:[debit]});
  assert.deepEqual(next.saldos,linked.saldos);
});
test('P20 · el manifiesto contradictorio conserva ambas pruebas y suspende los efectos',async t=>{
  const {run,read}=await fixture(t);
  const v=await run('conflicto');
  assert.equal(status(v),'en_revision');assert.equal(v.entregas,0);
  assert.deepEqual(v.viajes[0].protegido,held);
  assert.deepEqual([v.saldos[0].debitado,v.saldos[0].recibido],[0,0]);
  assert.deepEqual(v.pruebas.map(p=>p.cantidad??null),[null,240,240,239]);
  assert.equal(status(await read('conflicto',{version:3})),'en_transito');
});
test('P20 · una cronología imposible tampoco confirma la entrega',async t=>{
  const {cases,send,run}=await fixture(t);await run('recibido',3);
  const [rec]=cases.recibido[3].argumentos.pruebas;
  const v=await send('recibido',3,{pruebas:[{...rec,ocurrida:3}]});
  assert.equal(status(v),'en_revision');assert.equal(v.entregas,0);
});
test('P20 · un fallo al final del lote de pruebas no deja el vínculo a medias',async t=>{
  const {cases,run,read,send}=await fixture(t);
  const before=await run('recibido',2);
  const [link,dep]=cases.recibido[2].argumentos.pruebas;
  for(const bad of [{...dep,fuente:'ciudades'},{...dep,observada:60},{...dep,ocurrida:11},
    {...dep,cuenta:'otra'},{...dep,tipo:'intento'},{...dep,cantidad:-1}]){
    await assert.rejects(send('recibido',2,{pruebas:[link,bad]}));
    assert.deepEqual(await read('recibido'),before);
  }
  await assert.rejects(send('recibido',2,{pruebas:[link,dep,{...dep,cantidad:239}]}),/prueba_reutilizada/);
  assert.deepEqual(await read('recibido'),before);
});
test('P20 · se rechazan retroceso de reloj y evidencia sin aviso previo',async t=>{
  const {send,read}=await fixture(t);await send('recibido');
  await assert.rejects(send('recibido',2,{version:1}),/falta_aviso/);
  await send('recibido',1);
  await assert.rejects(send('recibido',2,{segundo:1}),/reloj_anterior/);
  await assert.rejects(read('recibido',{segundo:3}),/reloj_anterior/);
});
test('P21 · acreditar el mármol de Este conserva íntegro el viaje de azufre de Oeste',async t=>{
  const {run,read}=await fixture(t);
  const v=await run('viajes'),before=await read('viajes',{version:3});
  const [east,west]=v.viajes;
  assert.equal(east.estado,'recibida');assert.equal(east.ingreso,320);
  assert.equal(west.estado,'declarada');assert.deepEqual(west,before.viajes[1]);
  assert.deepEqual(west.protegido,{carga:820,huecos:820,mercantes:2});
  assert.deepEqual(v.saldos.map(x=>[x.material,x.debitado,x.recibido]),[['marmol',320,320],['azufre',0,0]]);
  assert.equal(v.entregas,1);
});
test('P21 · vincular un movimiento a dos operaciones envía ambas a revisión',async t=>{
  const {run,send,cases}=await fixture(t);await run('viajes');
  const [link]=cases.viajes[3].argumentos.pruebas;
  const v=await send('viajes',3,{version:4,clave:'mal',pruebas:[{...link,id:'otra',operacion:'Oeste'}]});
  assert.deepEqual(v.viajes.map(o=>o.estado),['en_revision','en_revision']);
  assert.equal(v.entregas,0);assert.equal(v.flota.retenidos,3);
});
test('P21 · el mismo alias de movimiento en dos planes independientes no cruza operaciones',async t=>{
  const {run,read}=await fixture(t);
  const a=await run('viajes'),b=await run('conflicto');
  assert.deepEqual(await read('viajes'),a);
  assert.equal(b.entregas,0);assert.equal(a.entregas,1);
});
