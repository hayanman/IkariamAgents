import test from 'node:test';
import assert from 'node:assert/strict';
import {resources} from '../src/catalog.mjs';
import {tradeBalance} from '../src/trade-balance.mjs';
import {matchTrade} from '../src/trade-plan.mjs';
import {constructionJobs,constructionReport,readVisibleUpgrade,upgradeCosts} from '../src/construction.mjs';

const account={worldId:'test',accountId:'user'};
const profile={account,ageLimitSeconds:86400,cityIds:['1','2'],cityNames:{1:'A',2:'B'}};
const at='2026-02-02T08:00:00Z',building='Residencia del Gobernador';
const text='Ampliar\nNivel\n8\nDemoler\nNecesario para el nivel 9:\nMadera:\n1 200\nVino:\n190\n'+
  'Mármol:\n320\nCristal:\n240\nAzufre:\n500\nTiempo de construcción:\n2D 10h';
const quote={account,cityId:'2',city:'[1:2] B',observedAt:at,clock:'02.02.2026 9:00:00 CET',
  settled:true,status:'offered',building,text};
const goal={id:'obra',cityId:'2',building,target:9,dueMinutes:120,quote};
const generate=(patch={},census,when=at)=>constructionJobs(profile,when,[{...goal,quote:{...quote,...patch}}],census);
const cell={cityId:'2',building,active:false,level:8,count:1};

test('lector autónomo de la oferta visible, ignora otros paneles ocultos y rechaza duplicados',()=>{
  const values={'.serverTime a':quote.clock,'#changeCityForm a:not(.smallFont)':quote.city,
    '#js_mainBoxHeaderTitle':building,'#buildingUpgrade':text};
  const node=(innerText,width)=>({innerText,getBoundingClientRect:()=>({width,height:3})});
  const dom={querySelectorAll:s=>[node('antiguo',0),node(values[s],15)]};
  assert.deepEqual(readVisibleUpgrade(dom),{city:quote.city,clock:quote.clock,building,text});
  assert.throws(()=>readVisibleUpgrade({querySelectorAll:()=>[node('uno',1),node('dos',1)]}));
  assert.throws(()=>readVisibleUpgrade({querySelectorAll:()=>[]}));
});
test('residencia 8 a 9, cinco importes netos con separadores españoles sin doble descuento',()=>{
  const [job]=generate({},{rows:[cell]});
  assert.deepEqual(job.costs,{wood:1200,wine:190,marble:320,crystal:240,sulfur:500});
  assert.deepEqual(job.upgrade,{building,level:8,target:9,duration:'2D 10h',observedAt:at});
  assert.deepEqual(upgradeCosts(text.replace('1 200','1.200')).costs,job.costs);
  assert.throws(()=>generate({text:text.replace('Vino:\n190\n',''),zeroCost:['wine']}));
});
test('otros edificios permiten costes cero confirmados y conservan la identidad',()=>{
  const name='Carpintería';
  const q={...quote,building:name,text:text.replace(/Vino:[\s\S]*?Tiempo/,'Tiempo'),
    zeroCost:['wine','marble','crystal','sulfur']};
  const [job]=constructionJobs(profile,at,[{...goal,building:name,quote:q}]);
  assert.deepEqual(job.costs,{wood:1200});
  assert.throws(()=>upgradeCosts(q.text));
  assert.throws(()=>upgradeCosts(q.text,[...q.zeroCost,'wood']));
});
test('rechaza importes truncados, repetidos, aproximados, negativos y niveles saltados',()=>{
  for(const [from,to] of [['1 200','1,2M'],['240','-1'],['240',''],['Azufre','Vino'],['Vino','Oro'],
    ['Madera:\n1 200',''],['nivel 9','nivel 10'],['190','1.90'],['2D 10h','?'],['Nivel\n8','Nivel\n7']])
    assert.throws(()=>generate({text:text.replace(from,to)}),from);
});
test('el presupuesto se vincula a cuenta, ciudad, objetivo, hora de captura y estado de la cola',()=>{
  for(const patch of [{account:{...account,worldId:'otro'}},{cityId:'1'},{city:'[1:2] A'},
    {building:'Palacio'},{settled:false},{status:'active'},{status:'queued'},{status:'paid'},
    {status:undefined},{observedAt:'2026-02-02T08:00:01Z'},{clock:'02.02.2026 9:01:00 CET'}])
    assert.throws(()=>generate(patch));
  assert.throws(()=>generate({},undefined,'2026-02-03T08:00:00Z'));
  assert.throws(()=>constructionJobs(profile,at,[{...goal,target:10}]));
  assert.throws(()=>constructionJobs(profile,at,[goal,{...goal,id:'otro'}]));
  assert.throws(()=>constructionJobs(profile,at,[{...goal,costs:{wood:1}}]));
});
test('conciliación de censo, capital, obra activa y edificios repetidos',()=>{
  for(const patch of [{level:9},{level:null},{active:true},{count:2},{building:'Palacio'}])
    assert.throws(()=>generate({},{rows:[{...cell,...patch}]}));
  assert.throws(()=>constructionJobs({...profile,capitalId:'2'},at,[goal]));
});

function city(cityId,specialty,stocks,perHour=100) {
  const inventory=Object.fromEntries(resources.map(k=>[k,{stock:stocks[k]??0,capacity:5000,
    perHour:k==='wood'||k===specialty?perHour:0}]));
  return {cityId,islandId:cityId,specialty,tavern:{actual:10},inventory};
}
const dest=()=>city('2','marble',{wood:900,wine:220,marble:120,crystal:240,sulfur:500});
function project(c=dest(),minutes=42,availableShips=1) {
  const jobs=generate();
  const balance=tradeBalance({cities:[c,city('1','wine',{wood:1000,wine:100})],
    jobs,horizonMinutes:120,bufferMinutes:60});
  const fleet={availableShips,perShip:100};
  const plan=matchTrade(balance,{fleet,lanes:[{from:'1',to:'2',open:true,minutes}]});
  return constructionReport(jobs,balance,plan,fleet)[0];
}
test('descuenta stock y producción, aparta la taberna y cuantifica el único pedido pendiente',()=>{
  const r=project();
  assert.equal(r.status,'proposed');
  assert.equal(r.importUnits,100);
  assert.equal(r.minimumShipLoads,1);
  assert.deepEqual(r.materials.map(m=>[m.resource,m.fromStock,m.fromProduction,m.requested]),[
    ['wood',900,200,100],['wine',190,0,0],['marble',120,200,0],['crystal',240,0,0],['sulfur',500,0,0]]);
  assert.deepEqual(r.materials[0].arrivals,[{from:'1',minutes:42,units:100}]);
  assert.equal(r.readyInMinutes,120);
});
test('tiempo de acopio para el reparto elegido, separado de la duración de obra',()=>{
  const c=dest();
  c.inventory.marble.stock=320;
  c.inventory.wood.stock=1199;
  assert.equal(project(c).readyInMinutes,1);
  c.inventory.wood.stock=1200;
  assert.equal(project(c).readyInMinutes,0);
  c.inventory.wood.perHour=0;
  c.inventory.wood.stock=1100;
  assert.equal(project(c,42).readyInMinutes,42);
  assert.equal(project(c,121).readyInMinutes,null);
  assert.equal(project(c,42,0).readyInMinutes,null);
});
test('un compromiso local o un envío programado se resta una vez y nunca se acredita una mera propuesta',()=>{
  const c=dest();
  Object.assign(c.inventory.wood,{floor:20,held:10,scheduled:30});
  const r=project(c);
  assert.equal(r.materials[0].requested,160);
  assert.equal(r.materials[0].remaining,60);
  assert.equal(r.minimumShipLoads,2);
  assert.equal(r.readyInMinutes,null);
  assert.deepEqual(project(c),r);
});
test('un material sin lectura queda desconocido y el coste por encima del depósito pide revisión',()=>{
  const c=dest();
  delete c.inventory.crystal;
  c.inventory.wood.capacity=1000;
  const r=project(c);
  assert.equal(r.status,'review');
  assert.equal(r.importUnits,null);
  assert.equal(r.readyInMinutes,null);
  assert.equal(r.materials[3].requested,null);
  assert.deepEqual(r.materials[3].issues,['missing_reading']);
  assert.ok(r.materials[0].issues.includes('project_exceeds_capacity'));
});
test('el informe separa escasez física de una falta de barcos',()=>{
  const c=dest();
  c.inventory.crystal.stock=0;
  const r=project(c,40,0);
  assert.equal(r.materials[3].supplyGapNow,240);
  assert.equal(r.materials[0].supplyGapNow,0);
  assert.equal(r.materials[0].remaining,100);
  assert.equal(r.readyInMinutes,null);
});
test('no adelanta la disponibilidad del vino si la taberna también necesita una entrega',()=>{
  const c=dest(),jobs=generate(),fleet={availableShips:4,perShip:100};
  c.inventory.wine.stock=0;
  const balance=tradeBalance({cities:[c,city('1','wine',{wood:1000,wine:1500})],
    jobs,horizonMinutes:120,bufferMinutes:60});
  const plan=matchTrade(balance,{fleet,lanes:[{from:'1',to:'2',open:true,minutes:42}]});
  const [r]=constructionReport(jobs,balance,plan,fleet);
  assert.equal(r.materials[1].remaining,0);
  assert.equal(plan.requests[0].remaining,30);
  assert.equal(r.readyInMinutes,null);
});
