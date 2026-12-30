import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,readFileSync,writeFileSync,existsSync,symlinkSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as pause} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {openLedger} from '../src/store.mjs';
import {materialSession} from '../src/producer.mjs';
import {readVisibleMaterial} from '../src/visible-material.mjs';
import {importDeliveries,publishDelivery,publishOnce,waitOnce} from '../src/exchange.mjs';

const profile={binding:{host:'mundo.example',player:'Ejemplo'},account:{worldId:'mundo',accountId:'cuenta'},
  cityIds:['13','47'],productionByCity:{13:['wood','wine'],47:['wood','marble']},ageLimitSeconds:86400};
const {binding,account,cityIds}=profile;
const utc=s=>'2025-01-03T10:00:0'+s+'Z';
const clock=s=>'03.01.2025 11:00:0'+s+' CET';
const options={validFrom:utc(0),recordedAt:utc(8),premium:true};
const sample=(at,label,rows,total,proof='filter')=>({proof,report:{
  label,rows,total:String(total),transit:'0',exact:null,clock:clock(at)}});
const old=sample(0,'Vino',[['13','400','10/h','8/h'],['47','0','-','3/h']],400,'retained');
const wine=sample(1,'Vino',[['13','410','10/h','8/h'],['47','0','-','3/h']],410,'opened');
const wood=sample(2,'Madera',[['47','12','2/h'],['13','52','6/h']],64);
const marble=sample(3,'Mármol',[['13','17','-'],['47','12','7/h']],29);
const crystal=sample(4,'Cristal',[['13','1','-'],['47','2','-']],3);
const sulfur=sample(5,'Azufre',[['13','3','-'],['47','0','-']],3);
const final=sample(6,'Vino',[['13','400','10/h','8/h'],['47','0','-','3/h']],400);
const all=[old,wine,wood,marble,crystal,sulfur];
const payload=samples=>({v:1,scope:binding,samples});
const inbox=t=>{
  const dir=mkdtempSync(join(tmpdir(),'example-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return name=>join(dir,name);
};
function setup(t) {
  const path=inbox(t);
  const db=openLedger(':memory:');
  t.after(()=>db.close());
  for(const cityId of cityIds) db.saveCity({...account,cityId,name:'Ciudad '+cityId});
  const put=(name,samples)=>publishDelivery(path(name),binding,samples);
  const receive=(files,opts=options)=>importDeliveries(db,profile,files,opts);
  const read=()=>db.empire.read({...profile,knownAt:utc(9),validFrom:utc(0)});
  return {path,db,put,receive,read};
}

test('entregas de vino, inventario, contraste y reintento sin doble conteo',async t=>{
  const {put,receive,read}=setup(t);
  const a=await put('a',[old,wine]),b=await put('b',all),c=await put('c',[sulfur,final]);
  for(const [paths,expected] of [[[a],[5,0,5]],[[b],[11,5,16]],[[b,c],[5,16,16]],[[b,c],[0,21,16]],[[a],[0,5,16]]]){
    const r=await receive(paths);
    assert.deepEqual([r.insertados,r.repetidos,r.vigentes],expected);
    assert.equal(r.retenidas,1);
    assert.doesNotMatch(JSON.stringify(r),/ciudades|rows|Ejemplo|cuenta|clock|player|mundo/);
  }
  assert.equal(read().newest,utc(6));
  const strict=await receive([b,c],{...options,validFrom:utc(6)});
  assert.equal(strict.caducados,11);
  // En un imperio de dos ciudades, ambas cabeceras cubren los cuatro materiales.
  assert.equal(strict.siguiente,'city');
  assert.equal(strict.aperturas,2);
});
test('la hora de recepción no se anticipa ni se reemplaza en un reintento',async t=>{
  const {db,put,receive,read}=setup(t);
  const f=await put('vino',[wine]);
  await receive([f]);
  await receive([f],{...options,recordedAt:utc(9)});
  assert.equal(db.empire.read({...profile,validFrom:utc(0),knownAt:utc(7)}).counts.observed,0);
  assert(read().fields.filter(x=>x.status==='observed').every(x=>x.firstRecordedAt===utc(8)));
});
test('un ámbito ajeno o cambiado en un tramo se rechaza antes de escribir',async t=>{
  const {path,put,receive,read}=setup(t);
  const first=await put('first',[wine]);
  for (const [k,v] of [['host','otro.example'],['player','Otra']]){
    const alien=await publishDelivery(path(k),{...binding,[k]:v},[wood]);
    await assert.rejects(receive([first,alien]),/Cuenta o mundo/);
  }
  assert.equal(read().counts.observed,0);
});
test('un archivo parcial, excesivo, adicional o de versión desconocida no entra en el registro',async t=>{
  const {path,put,receive,read}=setup(t);
  const src=payload([wine]);
  const first=await put('válido',[wine]);
  const bad=path('truncado');
  for(const text of ['','{"v":1','x'.repeat(262145),JSON.stringify({...src,v:2}),
    JSON.stringify({...src,html:'inesperado'}),
    JSON.stringify(payload([{...wine,report:{...wine.report,total:['1,00M']}}])),
    JSON.stringify(payload([{...wine,report:{...wine.report,clock:[wine.report.clock]}}])),JSON.stringify(payload([{...wine,report:{...wine.report,url:'x'}}]))]){
    writeFileSync(bad,text);
    await assert.rejects(receive([first,bad]));
    assert.equal(read().counts.observed,0);
  }
});
test('el intercambio rechaza un enlace a un archivo válido',async t=>{
  const {path,put,receive}=setup(t);
  const first=await put('válido',[wine]);
  try {symlinkSync(first,path('enlace'));}
  catch(error) {
    if(process.platform==='win32'&&error.code==='EPERM')return t.skip('Windows deniega la creación de enlaces');
    throw error;
  }
  await assert.rejects(receive([path('enlace')]));
});
test('un importe incoherente al final bloquea también el primer filtro',async t=>{
  const {put,receive,read}=setup(t);
  const broken=structuredClone(wood);
  broken.report.total='65';
  const file=await put('mal',[wine,broken]);
  await assert.rejects(receive([file]),/Total incoherente/);
  assert.equal(read().counts.observed,0);
});
test('una colisión posterior revierte el primer INSERT de la misma transacción',async t=>{
  const {put,receive,read}=setup(t);
  const prior={...wood,proof:'opened'};
  await receive([await put('inicial',[prior])]);
  const clash=structuredClone(wood);
  clash.report.transit='2';
  clash.report.total='66';
  const file=await put('cambio',[wine,clash]);
  await assert.rejects(receive([file]),/Colisión de revisión/);
  assert.equal(read().counts.observed,4);
  assert.equal((await receive([await put('solo',[wine])])).insertados,5);
});
test('una captura retenida, una transición sin referencia o con saldos anteriores no renuevan datos',async t=>{
  const {put,receive,read}=setup(t);
  assert.equal((await receive([await put('old',[old])])).insertados,0);
  await assert.rejects(receive([await put('huérfano',[wood])]),/enlace/);
  const stale=sample(3,'Cristal',[['13','410','-'],['47','0','-']],410);
  await assert.rejects(receive([await put('stale',[wine,stale])]),/cambio de saldos/);
  assert.equal(read().counts.observed,0);
});
test('validar ciudades, reloj, orden temporal y umbral antes de escribir',async t=>{
  const {put,receive,read}=setup(t);
  const bad=structuredClone(wine);
  bad.report.rows[0][0]='14';
  await assert.rejects(receive([await put('ajena',[bad])]),/ciudades/);
  await assert.rejects(receive([await put('desorden',[wine,wood,wine])]),/Reloj/);
  await assert.rejects(receive([await put('futuro',[wine])],{...options,recordedAt:utc(0)}),/Reloj/);
  await assert.rejects(receive([await put('umbral',[wine])],{...options,validFrom:utc(9)}),/Ventana/);
  assert.equal(read().counts.observed,0);
});
test('la entrega se publica una vez y el archivo de datos solo no activa al receptor',async t=>{
  const {path,receive,read}=setup(t);
  const dir=path('entrada');
  let done=false;
  const waiting=waitOnce(dir,3000).then(p=>{done=true;return receive([p])});
  while(!existsSync(dir))await pause(2);
  const json=await publishDelivery(join(dir,'data.json'),binding,all);
  await pause(190);
  assert.equal(done,false);
  assert.equal(read().counts.observed,0);
  const content=readFileSync(json,'utf8');
  await assert.rejects(publishOnce(dir,binding,[wine]),{code:'EEXIST'});
  assert.equal(readFileSync(json,'utf8'),content);
  writeFileSync(join(dir,'ready'),'');
  assert.equal((await waiting).vigentes,16);
  await assert.rejects(waitOnce(dir,200),{code:'EEXIST'});
});
test('el receptor caduca si no aparece el cierre y rechaza confirmaciones no vacías',async t=>{
  const path=inbox(t);
  await assert.rejects(waitOnce(path('no'),2),/agotado/);
  await assert.rejects(waitOnce(path('tiempo'),0),/inválido/);
  const dir=path('marca');
  const pending=waitOnce(dir,2000);
  while(!existsSync(dir))await pause(2);
  // El receptor puede consultar la marca entre la creación y la escritura.
  // Publicamos la marca inválida completa para que nunca aparezca vacía.
  writeFileSync(join(dir,'pending'),'otro');
  renameSync(join(dir,'pending'),join(dir,'ready'));
  await assert.rejects(pending,/Confirmación/);
});
test('productor de pantalla, archivo y SQLite respetan identidad, filtro y suma',async t=>{
  const {path,receive}=setup(t);
  const session=materialSession(profile);
  const dir=path('productor');
  mkdirSync(dir);
  const tab={url:async()=>'https://mundo.example/',playwright:{
    getByRole:(role,{name})=>({isVisible:async()=>role==='link' && name===binding.player}),
    evaluate:async fn=>{assert.equal(fn,readVisibleMaterial);return wine.report;}
  }};
  await assert.rejects(session.deliver(dir),/Sin lecturas/);
  await assert.rejects(session.observe({...tab,url:async()=>'https://falso.example/'},'wine','opened'),/Sesión/);
  await assert.rejects(session.observe(tab,'wood','opened'),/Filtro/);
  await session.observe(tab,'wine','opened');
  assert.equal(await session.deliver(dir),'Lote cerrado');
  assert.equal((await receive([join(dir,'data.json')])).insertados,5);
});
test('la ayuda emergente solo se acepta si las filas siguen siendo las mismas',async t=>{
  const {path,receive}=setup(t);
  const session=materialSession(profile);
  const base=sample(1,'Vino',[['13','1000000','10/h','8/h'],['47','0','-','3/h']],'1,00M','opened').report;
  const next={...base,exact:'1000000'};
  const fake=[base,{...next,transit:'1'},base,next];
  const tab={url:async()=>'https://mundo.example/',move:async()=>{},getAXState:async()=>'',playwright:{
    getByRole:()=>({isVisible:async()=>true}),evaluate:async()=>fake.shift(),
    locator:()=>({evaluate:async()=>[12,15]})
  }};
  await assert.rejects(session.observe(tab,'wine','opened'),/transición/);
  await session.observe(tab,'wine','opened');
  const dir=path('ayuda');
  mkdirSync(dir);
  await session.deliver(dir);
  assert.equal((await receive([join(dir,'data.json')])).insertados,5);
});
test('el comando imprime solo el recibo y conserva el registro tras cerrar el proceso',async t=>{
  const path=inbox(t);
  const file=await publishDelivery(path('datos.json'),binding,all);
  writeFileSync(path('perfil'),JSON.stringify(profile));
  const cli=fileURLToPath(new URL('../bin/receive.mjs',import.meta.url));
  const run=p=>spawnSync(process.execPath,[cli,path('perfil'),path('copia.sqlite'),p],{encoding:'utf8'});
  const first=run(file),replay=run(file);
  assert.equal(first.status,0);
  assert.equal(JSON.parse(first.stdout).insertados,16);
  assert.equal(JSON.parse(replay.stdout).repetidos,16);
  const err=run(path('falta'));
  assert.equal(err.status,1);
  assert.equal(err.stdout,'');
  assert.doesNotMatch(err.stderr,/cuenta|Ejemplo|falta|mundo/);
});
