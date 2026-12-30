import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {openLedger} from '../src/store.mjs';
import {resources} from '../src/catalog.mjs';
import {planSession} from '../src/trade-session.mjs';

const account={worldId:'test',accountId:'user'};
const profile={account,binding:{host:'test.example',player:'Ejemplo'},
  cityNames:{1:'Test 1',2:'Test 2'},capitalId:'1',
  cityIds:['1','2'],ageLimitSeconds:86400,productionByCity:{1:['wood','wine'],2:['wood','marble']}};
const start='2026-02-02T08:00:00Z',after='2026-02-02T08:05:00Z';
const options={account,islandByCity:{1:'north',2:'south'},horizonMinutes:480,bufferMinutes:0,
  fleet:{availableShips:2,perShip:200},lanes:[{from:'1',to:'2',open:true,minutes:120}]};
const schedule=[{originId:'1',destinationId:'2',hour:11,units:2000,resource:'wine',
  slot:'0',validThrough:'2026-02-03T08:00:00Z'}];

function setup(t,routes=[]) {
  const temp=mkdtempSync(join(tmpdir(),'trade-'));
  const file=join(temp,'estado.sqlite');
  const ledger=openLedger(file);
  const cityData=[];
  for(const id of profile.cityIds) {
    ledger.saveCity({...account,cityId:id,name:'Test '+id});
    const stocks={},capacity={},production_per_hour={},field_times={wine_consumption_per_hour:start};
    for(const k of resources) {
      stocks[k]=k==='wine'?(id==='1'?1000:240):0;
      capacity[k]=5000;
      field_times['stocks.'+k]=start;
      field_times['capacity.'+k]=start;
      if(profile.productionByCity[id].includes(k)) {
        production_per_hour[k]=100;
        field_times['production_per_hour.'+k]=start;
      }
    }
    cityData.push({id,stocks,capacity,production_per_hour,field_times,wine_consumption_per_hour:id==='1'?20:60});
  }
  ledger.observations.capture(account,{...account,source:'sample',captureId:'first',recordedAt:start,cities:cityData});
  if(routes)ledger.incidents.capture(profile,profile.binding,[
    {kind:'routes',item:{observedAt:start,routes}},{kind:'tavern',item:{observedAt:start,
      cityId:'1',level:3,selectedPerHour:20}}],start);
  writeFileSync(join(temp,'perfil.json'),JSON.stringify(profile));
  writeFileSync(join(temp,'sesion.json'),JSON.stringify({mode:'current'}));
  const run=(time=start,o=options)=>{
    const db=new DatabaseSync(file,{readOnly:true});
    try {return planSession(db,profile,time,o);} finally {db.close();}
  };
  t.after(()=>{ledger.close();rmSync(temp,{recursive:true,force:true,maxRetries:3});});
  return {ledger,run,file,temp};
}

test('la sesión calcula la demanda a partir de las lecturas privadas sin modificar la base',t=>{
  const {run,file}=setup(t);
  const bytes=readFileSync(file);
  const r=run();
  assert.equal(r.balance.balances.length,10);
  assert.deepEqual(r.balance.reviews,[]);
  assert.equal(r.plan.voyages[0].cargo.wine,240);
  assert.equal(r.plan.ships,2);
  assert.deepEqual(run(),r);
  assert.deepEqual(readFileSync(file),bytes);
});
test('el horario protege el origen y evita duplicar una llegada futura sin abonarla',t=>{
  const {run}=setup(t,schedule);
  const r=run();
  assert.deepEqual(r.warnings,[]);
  assert.equal(r.balance.imports[0].requested,240);
  assert.equal(r.balance.islands[0].exports.wine,0);
  assert.equal(r.routes[0].routeStatus,'shortfall');
  assert.equal(r.routes[0].maxNowIfReplaced,1000);
  assert.equal(r.plan.voyages.length,0);
  assert.deepEqual(r.plan.requests[0].reasons,['existing_route']);
  assert.equal(r.maintenance.lines[0].perDay,1440);
  assert.ok(run('2026-02-02T10:01:00Z').warnings.includes('check_route_0'));
});
test('sin horario contrastado hay balance y no se sugiere un viaje',t=>{
  const {run}=setup(t,null);
  const r=run();
  assert.ok(r.warnings.includes('refresh_schedule'));
  assert.equal(r.plan.remaining,240);
  assert.equal(r.plan.ships,0);
});
test('la lectura reciente de capacidad y los compromisos de origen limitan la carga',t=>{
  const {run}=setup(t);
  const r=run(start,{...options,policies:{1:{floor:{wine:700},held:{wine:200}}}});
  assert.equal(r.plan.voyages[0].cargo.wine,100);
  assert.equal(r.plan.remaining,140);
});
test('se rechaza una cuenta, opción, isla o reserva que no corresponde al perfil',t=>{
  const {run}=setup(t);
  for(const patch of [{account:{...account,worldId:'otro'}},{islandByCity:{1:'solo'}},
    {policies:{2:{floor:{wn:40}}}},{policies:{3:{}}},{policies:{2:{held:{wine:-2}}}},
    {horizonte:30},{islandByCity:{1:'same',2:'same'}}])
    assert.throws(()=>run(start,{...options,...patch}));
});
test('los cambios de sesión posteriores no se filtran hacia un corte anterior',t=>{
  const {ledger,run}=setup(t);
  ledger.shipments.ingest(account,[{kind:'session',source:'player',observedAt:after,recordedAt:after,evidenceId:'s'}]);
  assert.equal(run().plan.ships,2);
  assert.equal(run(after).plan.ships,0);
  assert.ok(run(after).balance.reviews.some(x=>x.reason==='check_shipments'));
  assert.ok(run('2026-02-03T08:00:00Z').balance.reviews.some(x=>x.reason==='refresh_stock'));
});
test('un envío sin recepción bloquea el saldo pendiente, una recepción probada se abona una sola vez',t=>{
  const {ledger,run}=setup(t);
  const fact=(kind,source,at)=>({kind,source,evidenceId:kind,movementId:'m',originId:'1',destinationId:'2',
    cargo:{wine:200},observedAt:at,recordedAt:at,at});
  ledger.shipments.ingest(account,[fact('debit','port',after)]);
  assert.ok(run(after).balance.reviews.some(x=>x.cityId==='2'&&x.reason==='check_shipments'));
  const time='2026-02-02T08:10:00Z';
  ledger.shipments.ingest(account,[fact('receipt','cities',time)]);
  const result=run(time);
  assert.equal(result.balance.coverage.find(x=>x.cityId==='2').stock,429);
  assert.equal(result.balance.imports[0].requested,51);
  assert.deepEqual(result,run(time));
});
test('el efecto del santuario invalida la explotación anterior y deja intacta la demanda ajena',t=>{
  const {ledger,run}=setup(t);
  const readings=Object.fromEntries(resources.map(k=>[k,k==='wine'?
    {worship:1000,timer:'3D',donation:{from:after,through:after}}:{worship:0,timer:'-'}]));
  ledger.shrine.capture(profile,profile.binding,[{cityId:'1',observedAt:after,level:5,favor:200,readings}],after);
  const r=run(after);
  assert.equal(r.plan.ships,0);
  assert.equal(r.balance.reviews[0].reason,'refresh_after_donation');
  assert.equal(r.balance.imports[0].cityId,'2');
  assert.equal(r.maintenance.review,true);
  assert.equal(run().plan.ships,2);
});
test('el terminal lee una copia actual y rechaza el respaldo',t=>{
  const {temp}=setup(t);
  const path=fileURLToPath(new URL('../bin/trade.mjs',import.meta.url));
  const scenario=join(temp,'ejemplo.json');
  writeFileSync(scenario,JSON.stringify(options));
  const command=()=>spawnSync(process.execPath,[path,temp,start,scenario],{encoding:'utf8'});
  const r=command();
  assert.equal(r.status,0,r.stderr);
  assert.equal(JSON.parse(r.stdout).plan.remaining,0);
  writeFileSync(join(temp,'sesion.json'),JSON.stringify({mode:'fallback'}));
  assert.equal(command().status,1);
});

test('el terminal transforma la oferta en solicitudes y recalcula sus prioridades sin cambiar SQLite',t=>{
  const {temp,file}=setup(t);
  const bytes=readFileSync(file);
  const scenario=join(temp,'obra.json');
  const path=fileURLToPath(new URL('../bin/trade.mjs',import.meta.url));
  const building='Residencia del Gobernador';
  const quote={account,cityId:'2',city:'[1:2] Test 2',building,settled:true,status:'offered',observedAt:start,
    clock:'02.02.2026 9:00:00 CET',text:'Ampliar Nivel 8 Demoler Necesario para el nivel 9: '+
      'Madera: 300 Vino: 120 Mármol: 150 Cristal: 50 Azufre: 80 Tiempo de construcción: 2D 10h'};
  const upgrades=[{id:'rg',cityId:'2',building,target:9,priority:70,dueMinutes:120,quote}];
  const jobs=[{id:'tropa',cityId:'1',kind:'military',costs:{sulfur:80},dueMinutes:120}];
  const execute=mode=>{
    writeFileSync(scenario,JSON.stringify({...options,mode,upgrades,jobs,policies:{2:{tavernPriority:75}}}));
    return spawnSync(process.execPath,[path,temp,start,scenario],{encoding:'utf8'});
  };
  const peace=JSON.parse(execute('peace').stdout);
  assert.equal(peace.construction[0].importUnits,350);
  assert.deepEqual(peace.construction[0].materials.map(m=>m.requested),[100,120,0,50,80]);
  assert.deepEqual(peace.plan.requests.map(r=>r.priority),[75,70,70,70,70,40]);
  const war=JSON.parse(execute('war').stdout);
  assert.deepEqual(war.plan.requests.map(r=>r.priority),[100,75,70,70,70,70]);
  assert.equal(war.plan.requests[0].kind,'military');
  assert.equal(war.construction[0].readyInMinutes,null);
  quote.status='paid';
  assert.equal(execute('war').status,1);
  assert.deepEqual(readFileSync(file),bytes);
});

const multiScenario={...options,fleet:{availableShips:1,perShip:100},
  lanes:[{from:'1',to:'2',open:true,outboundSeconds:120}],
  multiTrip:{ports:{1:{loadPerMinute:100}},batchShips:1}};
test('el terminal reserva y reutiliza un único barco sin escribir en la sesión',t=>{
  const {temp,file,run}=setup(t);
  const bytes=readFileSync(file);
  const scenario=join(temp,'viajes.json');
  writeFileSync(scenario,JSON.stringify(multiScenario));
  const path=fileURLToPath(new URL('../bin/trade.mjs',import.meta.url));
  const command=spawnSync(process.execPath,[path,temp,start,scenario],{encoding:'utf8'});
  assert.equal(command.status,0,command.stderr);
  const result=JSON.parse(command.stdout);
  assert.deepEqual(result,run(start,multiScenario));
  assert.deepEqual(result.plan.voyages.map(v=>v.seconds.start),[0,180,360]);
  assert.equal(result.plan.remaining,0);
  assert.equal(result.plan.voyages[2].load,40);
  assert.deepEqual(readFileSync(file),bytes);
});
test('la ruta vigente retiene mercantes y evita duplicar el abono incluso ante un déficit previsto',t=>{
  const {run}=setup(t,schedule);
  const o=structuredClone(multiScenario);
  o.fleet.availableShips=25;
  const r=run(start,o);
  // 20 minutos de carga más dos de ida. No se reserva una vuelta.
  assert.deepEqual(r.plan.holds,[{slot:'0',from:'1',to:'2',start:7200,end:8520,loadEnd:8400,ships:20}]);
  o.multiTrip.ports[2]={unloadPerMinute:1,busyUntilSeconds:8000};
  assert.deepEqual(run(start,o).plan,r.plan);
  assert.deepEqual(r.plan.requests[0].reasons,['existing_route']);
  assert.equal(r.plan.freeShips,25);
  assert.equal(r.plan.proposed,0);
  o.lanes=[];
  assert.equal(run(start,o).plan.freeShips,5);
  o.multiTrip.routeBusySeconds={'0':600};
  assert.equal(run(start,o).plan.freeShips,25);
  o.multiTrip.routeBusySeconds={'99':600};
  assert.throws(()=>run(start,o));
});
test('sin horario comprobado la simulación multiviaje conserva la necesidad y detiene los despachos',t=>{
  const {run}=setup(t,null);
  const r=run(start,multiScenario);
  assert.deepEqual(r.warnings,['refresh_schedule']);
  assert.equal(r.plan.remaining,240);
  assert.equal(r.plan.voyages.length,0);
});
test('se rechazan opciones desconocidas y las duraciones de una sola salida en el calendario',t=>{
  const {run}=setup(t);
  assert.throws(()=>run(start,{...multiScenario,lanes:options.lanes}));
  assert.throws(()=>run(start,{...multiScenario,multiTrip:{magic:1}}));
  assert.throws(()=>run(start,{...multiScenario,fleet:undefined}));
  const lane=multiScenario.lanes[0];
  assert.throws(()=>run(start,{...multiScenario,lanes:[{...lane,ownership:'external',returnSeconds:60}]}));
});

test('una ruta utiliza la mejora al inicio de su carga y la cabecera se valida en cada corte',t=>{
  const {run}=setup(t,schedule);
  const fleet={observedAt:start,free:10,total:12,upgradeLevel:0,changes:[
    {at:'2026-02-02T10:00:00Z',upgradeLevel:10}]};
  const r=run(start,{...multiScenario,fleet});
  assert.equal(r.plan.holds[0].ships,3);
  assert.equal(r.plan.fleet.current.perShip,500);
  assert.equal(run(start,{...options,fleet}).plan.fleet.current.availableShips,10);
  assert.throws(()=>run(start,{...options,fleet:{...fleet,observedAt:'2026-02-01T08:00:00Z'}}),/lectura/);
});

test('señala el déficit de mercantes si vence el bonus mientras está en curso una ruta programada',t=>{
  const {run}=setup(t,schedule);
  const fleet={observedAt:start,purchasedShips:3,bonusShips:1,busyShips:0,upgradeLevel:0,
    bonusUntil:'2026-02-02T10:01:00Z'};
  const r=run(start,{...multiScenario,fleet});
  assert.equal(r.plan.holds[0].ships,4);
  assert.deepEqual(r.plan.fleet.conflicts,[{atSeconds:7260,missingShips:1}]);
  assert.equal(r.plan.freeShips,3);
});
