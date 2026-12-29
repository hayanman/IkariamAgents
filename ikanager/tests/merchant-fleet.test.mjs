import test from 'node:test';
import assert from 'node:assert/strict';
import {shipCapacity,fleetTimeline,fleetReading} from '../src/merchant-fleet.mjs';

const at='2026-03-01T22:00:00Z',end='2026-03-01T22:01:00Z',later='2026-03-01T22:02:00Z';
const read={observedAt:at,purchasedShips:12,bonusShips:3,busyShips:4,upgradeLevel:2};

test('la carga base y las mejoras admiten nivel o lectura directa',()=>{
  for(let n=0;n<100;n++) {
    assert.equal(shipCapacity(n),500+20*n);
    const {current}=fleetTimeline({observedAt:at,free:2,total:3,perShip:shipCapacity(n)},at);
    assert.equal(current.upgradeLevel,n);
    assert.equal(current.capacity,2*shipCapacity(n));
  }
});
test('la cabecera de la inspección no identifica compras ni bonus',()=>{
  const header=fleetReading({at,free:11,total:15,assigned:4},2);
  const a=fleetTimeline(header,at).current;
  assert.equal(a.purchasedShips,null);
  assert.equal(a.bonusShips,null);
  assert.deepEqual([a.total,a.availableShips,a.busyShips,a.capacity],[15,11,4,5940]);
  assert.deepEqual(fleetTimeline({...read,total:15,free:11},at).current,fleetTimeline(read,at).current);
});
test('una compra mantiene ocupados y vencimiento, la renovación sustituye al bonus',()=>{
  const plan=fleetTimeline({...read,bonusUntil:later,changes:[
    {at:end,purchasedShips:13},{at:later,bonusShips:2,bonusUntil:'2026-03-01T22:03:00Z'}]},at);
  assert.deepEqual([0,60,119,120,180].map(t=>plan.at(t).availableShips),[11,12,12,11,9]);
  assert.equal(fleetTimeline({...read,bonusUntil:end},later).current.availableShips,8);
});
test('la pérdida de bonus no libera ocupados ni produce capacidad negativa',()=>{
  const t=fleetTimeline({...read,busyShips:14,bonusUntil:end,changes:[{at:later,purchasedShips:16}]},at);
  assert.equal(t.at(60).availableShips,0);
  assert.equal(t.at(120).availableShips,2);
});
test('rechaza lecturas incoherentes, incompletas, futuras y valores inseguros',()=>{
  for(const p of [{total:16},{busyShips:16},{busyShips:undefined},{free:14},{free:-1},{upgradeLevel:-1},
    {upgradeLevel:1.5},{perShip:500},{perShip:511,upgradeLevel:undefined},{purchasedShips:-1},
    {purchasedShips:undefined},{bonusShips:null},{bonusUntil:at},{changes:[{at:end,free:2},{at:end,free:1}]},
    {changes:[{at:end,daily:1}]},{changes:[{at,perShip:520}]},{observedAt:end},
    {availableShips:11},{bonusShips:0,bonusUntil:end},{purchasedShips:Number.MAX_SAFE_INTEGER}])
    assert.throws(()=>fleetTimeline({...read,...p},at));
  assert.throws(()=>fleetTimeline({observedAt:at,total:4,free:2},at));
  assert.throws(()=>fleetTimeline({observedAt:at,total:4,free:2,perShip:500,changes:[{at:end,bonusShips:2}]},at));
});
