import test from 'node:test';
import assert from 'node:assert/strict';
import {resources} from '../src/catalog.mjs';
import {tradeBalance,score} from '../src/trade-balance.mjs';
import {matchTrade,dailyWinePlan} from '../src/trade-plan.mjs';

function city(cityId,specialty,wine=300,actual=10) {
  const inventory=Object.fromEntries(resources.map(k=>[k,{stock:k==='wine'?wine:0,
    capacity:3000,perHour:0}]));
  return {cityId,islandId:cityId,specialty,tavern:{actual},inventory};
}
const job=(id,cityId,kind,priority,dueMinutes=120,wood=100)=>
  ({id,cityId,kind,priority,dueMinutes,costs:{wood}});
const lane=(to,minutes=45)=>({from:'A',to,minutes,open:true});
const transport={lanes:[lane('B'),lane('C',30),lane('D',60)],fleet:{perShip:100,availableShips:1}};
function sample() {
  const a=city('A','wine'),b=city('B','marble'),c=city('C','sulfur'),d=city('D','crystal',50,50);
  Object.assign(a.inventory.wood,{stock:100,perHour:100});
  a.inventory.wine.perHour=100;
  const jobs=[job('obra','B','construction'),job('tropa','C','military')];
  return {cities:[a,b,c,d],jobs,horizonMinutes:180,bufferMinutes:0};
}
const queue=plan=>plan.requests.map(v=>[v.id,v.priority,v.proposed]);
const run=(input,mode)=>matchTrade(tradeBalance({...input,mode}),transport);
test('mismo corte en paz, guerra y paz, sin modificar los pedidos ni la flota',()=>{
  const data=sample(),copy=structuredClone(data);
  const a=run(data),b=run(data,'war');
  assert.deepEqual(queue(a),[['tavern/D',90,100],['obra',60,0],['tropa',40,0]]);
  assert.deepEqual(queue(b),[['tropa',100,100],['tavern/D',90,0],['obra',60,0]]);
  assert.equal(b.voyages[0].lines[0].priority,100);
  assert.equal(b.voyages[0].lines[0].basePriority,40);
  assert.equal(b.freeShips,0);
  assert.deepEqual(data,copy);
  assert.deepEqual(run(data,'peace'),a);
});
test('en guerra incluso la prioridad militar mínima supera la máxima civil',()=>{
  const data=sample();
  data.jobs[0].priority=100;
  data.jobs[1].priority=1;
  data.cities[3].tavern.priority=100;
  assert.deepEqual(queue(run(data,'war')),[['tropa',100,100],['tavern/D',99,0],['obra',99,0]]);
  assert.deepEqual(queue(run(data,'peace')),[['tavern/D',100,100],['obra',100,0],['tropa',1,0]]);
  for(let m=1;m<=100;m++)for(let c=1;c<=100;c++)
    assert.ok(score('military',m,'war').priority>score('construction',c,'war').priority);
});
test('cada material puede tener su propia prioridad, con un valor heredado del proyecto',()=>{
  const data=sample();
  data.jobs[0].costs.wine=200;
  data.jobs[0].priority=2;
  data.jobs[0].resourcePriorities={wine:95};
  data.cities[1].inventory.wine.stock=130;
  const result=run(data);
  assert.deepEqual(result.requests.map(r=>[r.resource,r.priority,r.proposed]),
    [['wine',95,100],['wine',90,0],['wood',40,0],['wood',2,0]]);
  assert.equal(result.voyages[0].to,'B');
});
test('un puerto cerrado no consume flota y deja visible el pedido prioritario pendiente',()=>{
  const b=tradeBalance({...sample(),mode:'war'}),t=structuredClone(transport);
  t.lanes[1].open=false;
  const r=matchTrade(b,t);
  assert.deepEqual(queue(r),[['tropa',100,0],['tavern/D',90,100],['obra',60,0]]);
  assert.deepEqual(r.requests[0].reasons,['port_closed']);
});
test('dos prioridades militares empatan en 100 y conservan la preferencia original, el plazo y la identidad',()=>{
  const data=sample();
  data.jobs=[job('b','C','military',1,60),job('z','C','military',70,120),
    job('a','C','military',70,120),job('y','C','military',70,90)];
  const r=run(data,'war');
  assert.deepEqual(r.requests.map(v=>v.id),['y','a','z','b','tavern/D']);
  data.jobs.reverse();
  data.cities.reverse();
  assert.deepEqual(run(data,'war'),r);
});
test('el orden de presentación de viajes respeta la prioridad incluso con distinta duración',()=>{
  const data=sample();
  data.cities[0].inventory.wood.stock=300;
  const t=structuredClone(transport);
  t.fleet.availableShips=3;
  const r=matchTrade(tradeBalance(data),t);
  assert.deepEqual(r.voyages.map(v=>v.lines[0].priority),[90,60,40]);
});
test('valores erróneos no se redondean ni se sustituyen por prioridades por defecto',()=>{
  for(const bad of [0,101,-1,1.5,NaN,Infinity,'99',null,true]) {
    const data=sample();
    data.jobs[0].priority=bad;
    assert.throws(()=>tradeBalance(data));
    data.jobs[0].priority=20;
    data.jobs[0].resourcePriorities={wood:bad};
    assert.throws(()=>tradeBalance(data));
    data.cities[2].tavern.priority=bad;
    data.jobs=[];
    assert.throws(()=>tradeBalance(data));
  }
  assert.throws(()=>tradeBalance({...sample(),mode:'unknown'}));
  const data=sample();
  data.jobs[0].resourcePriorities={crystal:1};
  assert.throws(()=>tradeBalance(data));
});
test('la prioridad de taberna también rige la propuesta diaria antes de la autonomía',()=>{
  const data=sample();
  data.cities[1].tavern.priority=100;
  data.cities[0].inventory.wine.perHour=20;
  const {lines}=dailyWinePlan(tradeBalance(data));
  assert.equal(lines[0].cityId,'B');
  assert.equal(lines[0].priority,100);
  assert.equal(lines[0].remaining,0);
  assert.deepEqual(lines.slice(1).map(l=>[l.cityId,l.remaining]),[['D',1200],['C',240]]);
});
test('guerra reserva para el gasto militar posterior y permite gastar lo que sí se repondrá',()=>{
  const c=city('C','sulfur');
  Object.assign(c.inventory.wood,{stock:100,capacity:100,perHour:10});
  const data={cities:[c],jobs:[job('civil','C','construction',100,60),job('mil','C','military',1,120)]};
  const get=mode=>tradeBalance({...data,mode}).allocations.map(v=>[v.id,v.local,v.requested]);
  assert.deepEqual(get('peace'),[['civil',100,0],['mil',10,90]]);
  assert.deepEqual(get('war'),[['mil',100,0],['civil',10,90]]);
});
test('tres vencimientos, seis órdenes de prioridad y comparación con todos los pagos locales factibles',()=>{
  const c=city('C','sulfur');
  let cases=0;
  for(const stock of [0,2,4])for(const rate of [0,1,3])for(const floor of [0,1])
    for(const costs of [[4,3,2],[1,4,3],[2,1,4],[4,4,4]]) {
      Object.assign(c.inventory.wood,{stock,capacity:4,perHour:rate,floor});
      const feasible=[];
      function enumerate(i,n,paid) {
        if(i===3){feasible.push(paid);return;}
        const stored=Math.min(4,n+rate);
        for(let pay=0;pay<=Math.min(costs[i],Math.max(0,stored-floor));pay++)
          enumerate(i+1,stored-pay,[...paid,pay]);
      }
      enumerate(0,stock,[]);
      for(const order of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]) {
        const jobs=costs.map((n,i)=>job('p'+i,'C','construction',100-order.indexOf(i),60*(i+1),n));
        const b=tradeBalance({cities:[c],jobs,horizonMinutes:180});
        const expected=feasible.map(p=>order.map(i=>p[i])).sort((a,b)=>b[0]-a[0]||b[1]-a[1]||b[2]-a[2])[0];
        assert.deepEqual(b.allocations.map(v=>v.local),expected);
        cases++;
      }
    }
  assert.equal(cases,432);
});
