import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync,execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync,cpSync} from 'node:fs';
import {openLedger} from '../src/store.mjs';
import {sessionHost} from '../src/session-host.mjs';

const script=fileURLToPath(new URL('../bin/session.py',import.meta.url));
const manual=fileURLToPath(new URL('../bin/manual.mjs',import.meta.url));
const slot='Ikanager-Ejemplo',seed=slot+'-prueba.zip',index=slot+'-Inicio.json';
const account={worldId:'mundo',accountId:'cuenta'};
const profile={account,binding:{host:'mundo.example',player:'Ejemplo'},cityIds:['13','47'],
  productionByCity:{13:['wood','wine'],47:['wood','marble']},ageLimitSeconds:86400,premium:true};
const start='2025-01-03T10:00:00Z',notice='2025-01-03T10:05:00Z';
const city=id=>({...account,cityId:id,name:'Ciudad '+id});
const read=path=>JSON.parse(readFileSync(path,'utf8'));
const record=(db,id='later')=>db.record(city('13'),{source:'verificado',eventId:id,units:1600,
  observedAt:'2025-01-03T10:10:00Z',recordedAt:'2025-01-03T10:11:00Z'});
function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'sesion-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const work=x=>join(root,x),repo=work('archivos'),db=x=>join(work(x),'estado.sqlite');
  const current=()=>join(repo,read(join(repo,index)).current.name);
  mkdirSync(repo);
  function cli(args,ok=true) {
    const r=spawnSync('python3',[script,...args,...(args[0]==='prepare'?[]:['--folder',repo])],
      {encoding:'utf8',timeout:30000});
    assert.equal(r.status,ok?0:1,r.stderr||r.stdout||r.error?.message);
    const out=ok?r.stdout:r.stderr;
    assert.doesNotMatch(out,/Ciudad|"Ejemplo"|"cuenta"|worldId|Traceback|\.sqlite/);
    return JSON.parse(out);
  }
  const boot=(s,extra=[],ok=true)=>cli(['start',slot,work(s),...extra],ok);
  const save=(s,ok=true)=>cli(['save',work(s)],ok);
  const prepare=s=>cli(['prepare',work(s)]);
  const add=(s,id)=>{const l=openLedger(db(s));try{record(l,id);}finally{l.close();}};
  const l=openLedger(work('origen.sqlite'));
  for(const id of profile.cityIds) l.saveCity(city(id));
  l.record(city('13'),{source:'inicial',eventId:'uno',units:2000,observedAt:start,recordedAt:start});
  l.record(city('47'),{source:'inicial',eventId:'dos',units:500,observedAt:start,recordedAt:start});
  l.forecast(city('13'),{knownAt:start,targetAt:'2025-01-03T11:00:00Z',netUsePerHour:10,maxAgeMinutes:90});
  l.close();
  writeFileSync(work('perfil.json'),JSON.stringify(profile));
  execFileSync('python3',['-c',
    "import zipfile,sys\nwith zipfile.ZipFile(sys.argv[1],'x') as z:\n z.write('origen.sqlite')\n z.write('perfil.json')",
    join(repo,seed)],{cwd:root});
  const init=()=>{boot('primera',['--seed',seed]);assert.equal(save('primera').copia,1);};
  return {work,repo,db,current,cli,boot,save,prepare,add,init};
}

test('una sesión antigua admite rutas y conserva el historial al reabrir la copia',t=>{
  const {init,boot,save,db}=fixture(t);
  init();boot('nueva');
  const l=openLedger(db('nueva'));
  const item={observedAt:notice,routes:[{originId:'13',destinationId:'47',resource:'wine',
    units:300,hour:8,slot:'0',validThrough:'2025-01-05T00:00:00Z'}]};
  l.incidents.capture(profile,profile.binding,[{kind:'routes',item}],notice);
  l.close();
  assert.equal(save('nueva').copia,2);
  const b=boot('restaurada');
  assert.equal(b.copia,2);
  assert.equal(b.rutas[0][1],'review');
  const restored=openLedger(db('restaurada'));
  assert.deepEqual(restored.incidents.latest(account,'routes','all',notice),item);
  assert.equal(restored.summary(city('13')).forecasts,1);
  restored.close();
  assert.equal(save('restaurada').estado,'sin_cambios');
});
test('el santuario amplía una copia antigua y permite otra apertura de solo lectura',t=>{
  const {init,boot,save,db}=fixture(t);
  init();boot('santuario');
  const l=openLedger(db('santuario'));
  const readings=Object.fromEntries(['wine','wood','sulfur','marble','crystal']
    .map(k=>[k,k==='wine'?{worship:800,timer:'2D 23h'}:{worship:0,timer:'-'}]));
  l.shrine.capture(profile,profile.binding,[{cityId:'13',level:4,favor:120,readings,observedAt:notice}],notice);
  l.close();
  assert.equal(save('santuario').copia,2);
  const brief=boot('restaurada');
  assert.equal(brief.revisarSantuario,'2025-01-06T08:05:00Z');
  const restored=openLedger(db('restaurada'));
  assert.equal(restored.shrine.outlook(account,notice).resources.wine.worship,800);
  assert.equal(restored.summary(city('13')).forecasts,1);
  restored.close();
  assert.equal(save('restaurada').estado,'sin_cambios');
});
test('importar un panel por el terminal respeta el ámbito y el cierre de sesión',t=>{
  const {init,boot,prepare,work}=fixture(t);
  init();boot('lectura');
  const path=fileURLToPath(new URL('../bin/shrine.mjs',import.meta.url));
  const input=read(fileURLToPath(new URL('../examples/shrine.json',import.meta.url)));
  const run=patch=>spawnSync(process.execPath,[path,work('lectura')],
    {input:JSON.stringify({...input,...patch}),encoding:'utf8'});
  assert.equal(run({settled:false}).status,1);
  assert.equal(run({activeCityId:'47'}).status,1);
  assert.equal(run({scope:{...profile.binding,player:'ajeno'}}).status,1);
  const receipt=JSON.parse(run().stdout);
  assert.equal(receipt.guardados,1);
  assert.equal(receipt.revisarSantuario,'2025-01-06T10:00:00Z');
  assert.deepEqual(receipt.renovarProduccion,['wine']);
  assert.equal(JSON.parse(run().stdout).repetidos,1);
  prepare('lectura');
  assert.equal(run().status,1);
});
test('arranque sin índice, índice dañado y alta accidental sobre el existente',t=>{
  const {boot,init,repo,work}=fixture(t);
  assert.equal(boot('x',[],false).causa,'falta_indice');
  assert(!existsSync(work('x')));
  init();
  assert.equal(boot('x',['--seed',seed],false).causa,'inicio_ya_definido');
  writeFileSync(join(repo,index),'{');
  assert.equal(boot('x',[],false).estado,'bloqueado');
  assert(!existsSync(work('x')));
});
test('sesión nueva, reloj independiente, consulta en frío y cierre sin generar otra versión',t=>{
  const {init,boot,db,repo,save}=fixture(t);init();
  const prior=readFileSync(join(repo,index));
  const recent=boot('ayer',['--at','2025-01-04T10:00:00Z']);
  assert.deepEqual([recent.vigentes,recent.edadMaxSeg],[2,86400]);
  assert.equal(boot('hoy',['--at','2025-01-04T10:00:01Z']).caducados,2);
  assert.equal(save('ayer',false).causa,'solo_lectura');
  assert.equal(boot('real').copia,1);
  assert.equal(boot('real',[],false).causa,'sesion_existente');
  assert.equal(save('real').estado,'sin_cambios');
  const l=openLedger(db('real'));
  assert.equal(l.summary(city('13')).forecasts,1);
  assert.equal(l.latest(city('13'),start).reading.observed_at,start);
  l.close();
  assert.deepEqual(readFileSync(join(repo,index)),prior);
});
test('preparar y subir un ZIP sin confirmar el índice no lo activa',t=>{
  const {init,boot,add,prepare,repo,save,work,db}=fixture(t);init();
  boot('a');add('a');
  const {archivo}=prepare('a');
  cpSync(join(work('a'),'salida',archivo),join(repo,archivo));
  assert.equal(boot('b').copia,1);
  const l=openLedger(db('b'));assert.equal(l.summary(city('13')).readings,1);l.close();
  assert.equal(save('a').copia,2);
  assert.equal(boot('c').copia,2);
  const last=openLedger(db('c'));assert.equal(last.summary(city('13')).readings,2);last.close();
});
test('dos escritores desde la misma versión conservan el primero y detectan el conflicto',t=>{
  const {init,boot,add,save,db}=fixture(t);init();
  boot('a');boot('b');add('a','nuevoA');add('b','nuevoB');
  assert.equal(save('a').copia,2);
  assert.equal(save('b',false).causa,'conflicto_de_version');
  boot('c');
  const l=openLedger(db('c'));
  assert.equal(l.latest(city('13'),'2025-01-03T10:12:00Z').reading.event_id,'nuevoA');l.close();
});
test('ZIP truncado, respaldo con aviso, bloqueo de guardado y fallo de las dos copias',t=>{
  const {init,boot,work,repo,current,save}=fixture(t);init();
  boot('a');
  const report=()=>JSON.parse(execFileSync(process.execPath,[manual,work('a'),'aviso',notice],{encoding:'utf8'}));
  assert.deepEqual(report(),{guardados:1,repetidos:0});
  assert.deepEqual(report(),{guardados:0,repetidos:1});
  assert.equal(save('a').copia,2);
  const r=boot('ok');
  assert.equal(r.revisarEnvios,true);
  writeFileSync(current(),'roto');
  const fallback=boot('b');
  assert.deepEqual([fallback.copia,fallback.estado,fallback.vigentes,fallback.revisarEnvios],
    [1,'respaldo',0,true]);
  assert.equal(save('b',false).causa,'solo_lectura');
  rmSync(join(repo,read(join(repo,index)).previous.name));
  assert.equal(boot('c',[],false).causa,'sin_copia_valida');
  assert(!existsSync(work('c')));
});
test('si falta el ZIP reciente se puede consultar el respaldo original',t=>{
  const {init,boot,current}=fixture(t);init();
  rmSync(current());
  assert.equal(boot('recuperada').copia,0);
});
test('un perfil modificado, un reloj imposible y un esquema ajeno bloquean el guardado',t=>{
  const {init,boot,save,work,db}=fixture(t);init();
  assert.equal(boot('pasado',['--at','2025-01-03T09:00:00Z'],false).causa,'corte_futuro');
  boot('perfil');
  writeFileSync(join(work('perfil'),'perfil.json'),JSON.stringify({...profile,premium:false}));
  assert.equal(save('perfil',false).causa,'perfil_cambiado');
  boot('otro');
  const foreign=openLedger(db('otro'));foreign.saveCity({...city('13'),accountId:'ajena'});foreign.close();
  assert.equal(save('otro',false).causa,'cuenta_ajena');
  boot('schema');
  const d=new DatabaseSync(db('schema'));d.exec('CREATE TABLE otra(id TEXT)');d.close();
  assert.equal(save('schema',false).causa,'esquema_incompatible');
});
test('cambiar una cantidad histórica con el mismo número de filas impide el cierre',t=>{
  const {init,boot,save,db}=fixture(t);init();boot('a');
  const d=new DatabaseSync(db('a'));d.exec('UPDATE wine_readings SET units=30');d.close();
  assert.equal(save('a',false).causa,'historial_modificado');
  boot('b');
  const b=new DatabaseSync(db('b'));b.exec('DELETE FROM wine_forecasts');b.close();
  assert.equal(save('b',false).causa,'perdida_de_historial');
});
test('una escritura posterior a preparar el archivo obliga a rehacer la entrega',t=>{
  const {init,boot,save,add,prepare}=fixture(t);init();boot('a');
  add('a','uno');prepare('a');add('a','dos');
  assert.equal(save('a',false).causa,'sesion_modificada');
  assert.equal(boot('b').copia,1);
});
test('la copia de SQLite incluye datos confirmados en WAL pero omite una transacción sin confirmar',t=>{
  const {init,boot,save,db,add}=fixture(t);init();boot('a');
  const conn=new DatabaseSync(db('a'));
  try {
    conn.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');
    add('a');
    conn.exec('BEGIN IMMEDIATE; UPDATE wine_readings SET units=50');
    assert.equal(save('a').copia,2);
    conn.exec('ROLLBACK');
    boot('b');
    const l=openLedger(db('b'));
    assert.equal(l.latest(city('13'),'2025-01-03T10:12:00Z').reading.units,1600);l.close();
  } finally {conn.close();}
});
test('el aviso por sí solo no genera traslados, bloquea proyecciones y exige un contraste independiente',t=>{
  const {init,boot,save,db}=fixture(t);init();boot('a');
  const l=openLedger(db('a'));
  const signal={kind:'session',source:'player',activity:'shipments',evidenceId:'x',observedAt:notice,recordedAt:notice};
  l.shipments.ingest(account,[signal]);l.close();save('a');
  const r=boot('b',['--at','2025-01-03T10:06:00Z']);
  assert.deepEqual([r.vigentes,r.saldosPorRevisar,r.siguiente],[0,2,'merchant']);
  boot('c');
  const current=openLedger(db('c'));
  const knownAt='2025-01-03T11:00:00Z';
  const inspect=t=>current.empire.read({...profile,knownAt:t,validFrom:start});
  const forecast=()=>current.shipments.projectWine(city('13'),{knownAt,targetAt:knownAt,maxAgeMinutes:240,
    capacity:3000,productionPerHour:100,consumptionPerHour:60});
  assert.equal(inspect(start).counts.observed,2);
  assert.equal(current.shipments.review(account,knownAt).effects.length,0);
  assert.equal(forecast().issues[0].reason,'manual_session');
  record(current);
  assert.equal(inspect(knownAt).counts.review,1);
  assert.equal(forecast().issues[0].reason,'manual_shipments_pending');
  current.shipments.ingest(account,[{kind:'session_review',source:'review',evidenceId:'rev',
    sessionId:'x',basis:'Contraste de flota y registro ficticios',observedAt:knownAt,recordedAt:knownAt}]);
  assert.equal(forecast().status,'estimated');
  assert.equal(inspect(knownAt).counts.review,1);current.close();
});
test('el controlador verifica la versión antes y después del arranque remoto',async()=>{
  let rev=0;
  const catalog=async()=>({items:[{kind:'file',path:'/Ikanager/'+index,library_file_id:'id',version_id:String(rev++)}]});
  const host=sessionHost(slot,{catalog,run:async()=>({estado:'completo'})});
  await assert.rejects(host.start('x'),/versión/);
});
test('el controlador exige la versión de lectura al publicar y propaga un rechazo del proveedor',async()=>{
  const arc=slot+'-g000002-abc.zip';
  const base={id:'head',version:'4'};
  const items=[{kind:'file',path:'/Ikanager/'+index,library_file_id:base.id,version_id:base.version}];
  const catalog=async()=>({items:structuredClone(items)});
  const run=async([action])=>action==='prepare'?{archivo:arc}:{archivo:index,base};
  const upload=async(work,name,opts)=>{
    if (name===arc){
      items.push({kind:'file',path:'/Ikanager/'+name,library_file_id:'zip',version_id:'0'});
      return {id:'zip',version:'0'};
    }
    assert.deepEqual(opts.replace,base);throw Error('versión distinta');
  };
  await assert.rejects(sessionHost(slot,{catalog,run,upload}).save('x'),/versión distinta/);
});

test('un catálogo que tarda en mostrar el ZIP o índice solo provoca relecturas',async()=>{
  for (const resume of [false,true]) {
    const arc=slot+'-g000001-abc.zip';
    const archived={id:'a',version:'0'};
    const item=(name,id)=>({path:'/Ikanager/'+name,kind:'file',library_file_id:id,version_id:'0'});
    const items=resume?[item(arc,archived.id)]:[];
    const writes=[];
    let next=null,delays=0;
    async function catalog() {
      const current={items:structuredClone(items)};
      if (next) {items.push(next);next=null;}
      return current;
    }
    const run=async([action])=>action==='prepare'?{archivo:arc}:{archivo:index,base:null};
    const upload=async(work,name,opts)=>{
      assert.deepEqual(opts,{create:true});
      const result=name===arc?archived:{id:'b',version:'0'};
      writes.push(name);next=item(name,result.id);
      return result;
    };
    const host=sessionHost(slot,{catalog,run,upload,pause:async()=>{delays++;}});
    assert.deepEqual(await host.save('x',resume?archived:null),{estado:'guardado'});
    assert.deepEqual(writes,resume?[index]:[arc,index]);
    assert.equal(delays,resume?1:2);
  }
});

test('tm declara una intervención sin atribuir envíos, ni siquiera al reintentar o restaurar',t=>{
  const {init,boot,work,db,save}=fixture(t);init();boot('a');
  const args=[manual,work('a'),'turno-prueba',notice];
  const send=marker=>JSON.parse(execFileSync(process.execPath,[...args,marker],{encoding:'utf8'}));
  assert.deepEqual(send(' tm '),{guardados:1,repetidos:0});
  assert.deepEqual(send('TM'),{guardados:0,repetidos:1});
  assert.notEqual(spawnSync(process.execPath,[...args,'tmb']).status,0);
  assert.notEqual(spawnSync(process.execPath,args).status,0);
  assert.equal(save('a').copia,2);
  const c=boot('b');
  assert.equal(c.vigentes,0);
  assert(!c.revisarEnvios);
  const l=openLedger(db('b'));
  try {
    const ev=l.shipments.evidence(account,'player','turno-prueba');
    assert.equal(ev.activity,undefined);
    // Aislar el efecto del aviso del plazo de caducidad de la copia de ejemplo.
    const snapshot=l.empire.read({...profile,knownAt:ev.recordedAt,validFrom:start});
    assert.equal(snapshot.counts.review,2);
    const r=l.shipments.review(account,ev.recordedAt);
    assert.deepEqual(r.sessions,[notice]);
    assert.deepEqual([r.effects,r.movements,r.pendingSessions],[[],[],[]]);
    assert.equal(l.shipments.review(account,start).sessions.length,0);
  } finally {l.close();}
});
