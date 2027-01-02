import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sqliteAdapter} from './managed-db.mjs';
import {closureGate,seal46} from '../src/closure-gate.mjs';
import {exchange46} from '../src/closure-bench.mjs';
import {generateHistory,encode,decode} from '../examples/closure-data.mjs';
import {supplyCases} from '../examples/supply-cases.mjs';
import {supplyStore} from '../src/supply-store.mjs';
import {compareSupply} from '../src/supply-comparison.mjs';
import {planCases} from '../examples/plan-cases.mjs';
import {planService} from '../src/plan-store.mjs';
import {inMemory} from '../src/offline-store.mjs';
import {review} from '../src/offline-model.mjs';

const eq=assert.deepStrictEqual,host={service:true};
const query=(db,plan,params={})=>planService(db,'consultar_plan',{plan,...params},host);
const exec=(db,c)=>planService(db,c.nombre,c.argumentos,host);
async function lab(t){
  const db=sqliteAdapter();t.after(()=>db.close());
  for(const name of ['supply','plan','closure'])db.raw.exec(readFileSync(new URL('../src/'+name+'.sql',import.meta.url),'utf8'));
  const gate=closureGate(db,'4.6.0');
  await assert.rejects(gate.route(),/version_no_verificada/);
  const state=await gate.start();
  const live=(await gate.route()).db;
  const [cap]=await supplyStore(live).record([supplyCases()[0]]);
  const cases=planCases((await compareSupply(cap)).alternativas[0].id);
  for(const name of ['viajes','reserva','aviso','recibido','conflicto','paz','guerra'])
    for(const c of cases[name])await exec(live,c);
  return {db,live,gate,state,cases};
}
async function inspect(db){
  const plans=[];
  for(const name of ['viajes','reserva','aviso','recibido','conflicto','paz','guerra'])
    plans.push(await query(db,'demo-'+name));
  return {captura:await supplyStore(db).read('inicial'),plans};
}
async function paused(t){
  const x=await lab(t),{gate}=x;
  const tip=await gate.pause(1);
  return {...x,tip,...await gate.export()};
}
async function restored(t){
  const x=await paused(t);
  const s=await x.gate.restore(x.tip.seq,x.hash,x.backup);
  return {...x,seq:s.seq};
}
test('P24 · inicio único, versión fijada y transición ordenada',async t=>{
  const {db,gate}=await lab(t);
  await assert.rejects(gate.start(),/ya_iniciado/);
  await assert.rejects(closureGate(db,'4.7.0').route(),/version_no_verificada/);
  await assert.rejects(gate.pause(8),/transicion_invalida/);
  await assert.rejects(gate.restore(1,'-',{}),/transicion_invalida/);
  eq((await gate.status()).seq,1);
});
test('P24 · la petición preparada antes de la pausa tampoco puede escribir',async t=>{
  const {live,gate,hash,cases}=await paused(t);
  await assert.rejects(exec(live,cases.barco[0]));
  await assert.rejects(supplyStore(live).record([supplyCases()[1]]));
  eq((await gate.export()).hash,hash);
  const pausedDB=(await gate.route()).db;
  await assert.rejects(exec(pausedDB,cases.barco[0]),/solo_lectura/);
  await assert.rejects(supplyStore(pausedDB).record([supplyCases()[1]]),/solo_lectura/);
  eq((await query(pausedDB,'demo-conflicto')).viajes[0].estado,'en_revision');
});
test('P24 · un corte anterior, truncado o alterado no puede iniciar la copia',async t=>{
  const {gate,db,backup,hash}=await paused(t);
  for(const change of [b=>b.tables.h45_steps.pop(),b=>b.tables.h45_heads[0].seq++,
    b=>b.tables.h44_captures[0].payload='{}',b=>b.release='otro']){
    const b=structuredClone(backup);change(b);
    await assert.rejects(gate.restore(2,hash,b),/corte_divergente/);
    await assert.rejects(gate.restore(2,await seal46(JSON.stringify(b)),b),/corte_divergente/);
  }
  eq(db.raw.prepare('SELECT count(*) n FROM h46_recovery').get().n,0);
});
test('P24 · dos restauraciones concurrentes crean una sola copia y un solo cambio de fase',async t=>{
  const {gate,db,backup,hash}=await paused(t);
  const runs=await Promise.allSettled([1,2].map(()=>gate.restore(2,hash,backup)));
  eq(runs.filter(x=>x.status==='fulfilled').length,1);
  eq(db.raw.prepare('SELECT count(*) n FROM h46_recovery').get().n,9);
  eq((await gate.status()).seq,3);
});
test('P24 · un fallo a mitad de restauración revierte todos los registros',async t=>{
  const {gate,db,backup,hash}=await paused(t);
  db.raw.exec("CREATE TRIGGER pause_trial BEFORE INSERT ON h46_recovery WHEN new.bucket='h45_heads' BEGIN SELECT RAISE(ABORT,'fallo'); END;");
  await assert.rejects(gate.restore(2,hash,backup),/fallo/);
  eq(db.raw.prepare('SELECT count(*) n FROM h46_recovery').get().n,0);
  eq((await gate.status()).mode,'paused');
});
test('P24 · un lector de la réplica conserva los permisos, y consultar no reactiva',async t=>{
  const {gate,live}=await restored(t);
  const copy=await gate.route();
  eq(await inspect(live),await inspect(copy.db));
  await assert.rejects(planService(copy.db,'consultar_plan',{plan:'privado'},{user:'distinto'}),/plan_no_disponible/);
  await assert.rejects(planService(copy.db,'consultar_plan',{plan:'demo-viajes'},{}),/acceso_denegado/);
  assert.match(copy.inspection.codigo,/^R-[A-F0-9]{8}$/);
  eq((await gate.status()).mode,'restored');
});
test('P24 · una discrepancia de cálculo impide verificar o reabrir',async t=>{
  const {gate,hash}=await restored(t);
  let num=0;
  await assert.rejects(gate.verify(3,hash,async()=>({count:++num})),/resultado_divergente/);
  const code=(await gate.route()).inspection.codigo;
  const {state:s}=await gate.verify(3,hash,inspect);
  await assert.rejects(gate.resume(4,hash,s.assessment,code,async()=>({otro:true})),/resultado_divergente/);
  eq((await gate.status()).mode,'verified');
});
test('P24 · se conserva el bloqueo si aparece un hecho posterior a la copia',async t=>{
  const {gate,db,hash}=await restored(t);
  const code=(await gate.route()).inspection.codigo;
  const {state}=await gate.verify(3,hash,inspect);
  await supplyStore(db).record([supplyCases()[1]]);
  await assert.rejects(gate.resume(4,hash,state.assessment,code,inspect),/corte_divergente/);
  await assert.rejects(gate.route(),/corte_divergente/);
});
test('P24 · también se detecta una alteración posterior de la réplica',async t=>{
  const {gate,db,hash}=await restored(t);
  const code=(await gate.route()).inspection.codigo;
  const {state}=await gate.verify(3,hash,inspect);
  db.raw.exec("UPDATE h46_recovery SET data='[]' WHERE bucket='h45_steps'");
  await assert.rejects(gate.route(),/copia_divergente/);
  await assert.rejects(gate.resume(4,hash,state.assessment,code,inspect),/copia_divergente/);
});
test('P24 · requiere la inspección y el cotejo, y rechaza una sesión del ciclo anterior',async t=>{
  const {gate,hash,live,cases}=await restored(t);
  const code=(await gate.route()).inspection.codigo;
  await assert.rejects(gate.resume(3,hash,'-',code,inspect),/transicion_invalida/);
  const {state}=await gate.verify(3,hash,inspect);
  await assert.rejects(gate.resume(4,hash,'-',code,inspect),/corte_divergente/);
  await assert.rejects(gate.resume(4,hash,state.assessment,'-',inspect),/falta_comprobacion/);
  eq((await gate.resume(4,hash,state.assessment,code,inspect)).mode,'active');
  await assert.rejects(exec(live,cases.barco[0]));
  const db=(await gate.route()).db;
  eq(await exec(db,cases.barco[0]),await exec(db,cases.barco[0]));
  await gate.pause(5);
  const fresh=await gate.export();
  await assert.rejects(gate.restore(6,hash,fresh.backup),/corte_divergente/);
  eq((await gate.restore(6,fresh.hash,fresh.backup)).cycle,2);
});
test('P23 · la misma versión cambia al vencer y una evidencia tardía conserva los cortes anteriores',async t=>{
  const {gate}=await restored(t);
  const {db}=await gate.route();
  const before=await query(db,'demo-reserva',{segundo:59}),after=await query(db,'demo-reserva',{segundo:60});
  eq(before.recibo,after.recibo);
  eq([before.saldos[0].asignable,after.saldos[0].asignable],[160,400]);
  eq((await query(db,'demo-recibido',{version:2})).salidas,0);
  eq((await query(db,'demo-recibido')).entregas,1);
  eq((await query(db,'demo-conflicto')).entregas,0);
  eq((await query(db,'demo-paz')).saldos[0].asignable,100);
  eq((await query(db,'demo-guerra')).saldos[0].asignable,150);
});
test('P22 y P23 · se restaura el paquete aceptado en destinos separados y se rechazan otros datos',async t=>{
  const {db,gate}=await lab(t);
  const {copy,quick,info}=generateHistory(0),body=encode(copy);
  const pins={base0:{digest:await seal46(body),size:body.length}};
  const run=(action,x={})=>exchange46(db,pins,{action,name:'base0',...x});
  await assert.rejects(run('put',{body:body+'x'}));
  await assert.rejects(run('review',{name:'otro'}));
  await run('put',{body});
  for(const i of [1,2,3,4,5]){
    const s=await run('restore',{replica:i});
    const v=inMemory(info.scope,JSON.parse(decode(s.body)));
    eq(review(v,info.knownAt),JSON.parse(quick).view);
    eq((await run('restore',{replica:i})).body,body);
  }
  await assert.rejects(run('restore',{replica:6}));
  eq(db.raw.prepare('SELECT count(*) n FROM h46_benchmark').get().n,6);
  await gate.pause(1);
  await assert.rejects(run('put',{body}));
  eq((await run('open')).body,body);
});

import {savePoint,queryPoint} from '../examples/closure-tail.mjs';
test('P23 · un punto de control y los hechos posteriores reproducen todas las ramas',async t=>{
  const {db,live,cases}=await lab(t);
  for(const [id,commands] of Object.entries(cases)){
    const plan='demo-'+id;
    for(const c of commands)await exec(live,c);
    const rows=db.raw.prepare('SELECT * FROM h45_steps WHERE plan=? ORDER BY seq').all(plan);
    for(let n=1;n<=commands.length;n++){
      const head=rows[n-1];
      const {text,control}=await savePoint(rows.slice(0,n),head);
      for(let end=n;end<=commands.length;end++){
        const events=rows.slice(n,end),tip=rows[end-1];
        const stamp=JSON.parse(tip.body).time;
        for(const segundo of new Set([stamp,59,60,1800,8000].filter(x=>x>=stamp))){
          const view=await queryPoint(text,control,events,tip,segundo);
          const full=await query(live,plan,{version:end,segundo});
          for(const [key,value] of Object.entries(view))eq(value,full[key],key);
        }
      }
    }
  }
});
test('P23 · se rechazan un punto modificado, un salto, otra cuenta y un retroceso del reloj',async t=>{
  const {db}=await lab(t);
  const [a,b,c,d]=db.raw.prepare("SELECT * FROM h45_steps WHERE plan='demo-recibido' ORDER BY seq").all();
  const {text,control}=await savePoint([a],a);
  for(const args of [[text+' ',control,[],a,0],[text,control,[c,d],d,8000],
    [text,control,[b],{...b,owner:'otro'},5],[text,control,[b,c],c,0],
    [text,control,[b,{...c,body:b.body}],c,60],[text,control,[],c,60]])
    await assert.rejects(queryPoint(...args),/corte_no_verificado/);
});
