import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scoreTurn} from '../src/blind.mjs';

const route={kind:'shipment',originId:'A',destinationId:'B',cargo:{wine:12,wood:18}};
const building={kind:'upgrade',cityId:'B',building:'Museo',target:3};
const full={complete:true};

test('Un turno revelado a medias no permite medir precisión o sensibilidad',()=>{
  const r=scoreTurn([route,building],[{...route,cargo:{wood:18,wine:12}}]);
  assert.deepEqual(r.matches,[{predicted:0,actual:0}]);
  assert.deepEqual(r.unverified,[1]);
  assert.deepEqual([r.precision,r.recall,r.falsePositives],[null,null,null]);
});
test('Una coincidencia solo puntúa una vez, incluso con rutas repetidas',()=>{
  const r=scoreTurn([route,route,building],[route,{...building,target:4}],full);
  assert.equal(r.matches.length,1);
  assert.deepEqual(r.missed,[1]);
  assert.equal(r.falsePositives.length,2);
  assert.deepEqual([r.precision,r.recall],[1/3,1/2]);
  assert.equal(scoreTurn([route],[route,route],full).recall,1/2);
});
test('Un envío con otra cantidad, ruta o recurso adicional se mantiene separado',()=>{
  for(const patch of [{destinationId:'C'},{originId:'D'},{cargo:{wine:11,wood:18}},
      {cargo:{wine:12,wood:18,marble:1}}]){
    const r=scoreTurn([route],[{...route,...patch}],full);
    assert.deepEqual([r.precision,r.recall],[0,0]);
  }
  assert.equal(scoreTurn([building],[building],full).precision,1);
});
test('Una lista vacía o inválida nunca produce un porcentaje ficticio',()=>{
  const r=scoreTurn([],[],full);
  assert.deepEqual([r.precision,r.recall],[null,null]);
  for(const bad of [{...route,cargo:{}},{...route,cargo:{wine:0}},{...route,cargo:{wine:'12'}},
                     {...building,target:null},{kind:'other'}])
    assert.throws(()=>scoreTurn([bad],[],full));
  assert.throws(()=>scoreTurn([],[],{complete:'true'}));
});
