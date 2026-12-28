import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openLedger} from '../src/store.mjs';
import {readVisibleMaterial, visibleMaterialPage, clockUTC} from '../src/visible-material.mjs';

const clock = '19.01.2026 10:30:00 CET';
const time = '2026-01-19T09:30:00Z';
const account = {worldId:'ejemplo',accountId:'cuenta'};
const context = {...account,cityIds:['1','2'],captureId:'captura',requested:'wine',
  recordedAt:time,observedAt:time,settled:true,switched:false};
const report = {clock,label:'Vino',rows:[['1','2000','100/h','60/h'],['2','100','-','10/h']],
  transit:'50',total:'2150',exact:'850000'};

function view(label='Vino') {
  const box = innerText => ({innerText,getBoundingClientRect:()=>({width:20,height:10})});
  const city = ([id,stock,rate,use]) => {
    const cells = {storage:stock,production:rate,consumption:use};
    return {cells:[{id:'js_city'+id+'_name'}],querySelector:q=>box(cells[q.split('_').at(-1)])};
  };
  const total = box('2\u00a0150');
  const controls = {'#js_lvl_column_header':box('Nivel'),'#js_wine_consumption_header':box('Consumo'),
    '#js_cityUnterwegs_storage':box('50'),'#js_total_storage':total,'#js_total_storage:hover':total};
  const table = {...box(''),rows:[{},city(['1','2\u00a0000','100/h','60/h']),city(report.rows[1]),
    {cells:[{id:'js_cityUnterwegs_name'}],querySelector:()=>box('50')},
    {cells:[{}],querySelector:()=>total}],querySelector:q=>controls[q]};
  const elements = {'#resourceOverview table':table,'#GF_toolbar .serverTime a':box(clock),
    '#typeSelector':{...box(''),selectedOptions:[{textContent:label}]}};
  return {querySelector:q=>elements[q],querySelectorAll:()=>[box('850\u00a0000')]};
}

test('la proyección identifica columnas y no incorpora otras partes de la pantalla',()=>{
  assert.deepEqual(readVisibleMaterial(view()),report);
  assert.throws(()=>readVisibleMaterial(view('Todas las materias primas')));
  assert.throws(()=>readVisibleMaterial(view('Cristal')));
  assert.throws(()=>readVisibleMaterial({querySelector:()=>null}));
});
test('un total numérico prevalece sobre la ayuda antigua y el transporte se separa de las ciudades',t=>{
  const db=openLedger(':memory:');
  t.after(()=>db.close());
  for(const cityId of context.cityIds) db.saveCity({...account,cityId,name:'Ciudad '+cityId});
  const page=visibleMaterialPage(readVisibleMaterial(view()),context);
  assert.equal(page.cities[0].stocks.wine,2000);
  assert.equal(page.cities[1].production_per_hour,undefined);
  assert.equal(db.observations.capture(account,page).inserted,5);
  assert.equal(db.observations.capture(account,page).duplicates,5);
  assert.equal(page.transit,undefined);
});
test('un total abreviado requiere tanto la ayuda compatible como la suma exacta',()=>{
  const large = {...report,total:'1,23M',exact:'1230150',rows:[['1','1230000','0/h','0/h'],report.rows[1]]};
  assert.equal(visibleMaterialPage(large,context).cities[0].stocks.wine,1230000);
  for (const exact of [null,'820000','1230151']) assert.throws(()=>visibleMaterialPage({...large,exact},context));
  assert.throws(()=>visibleMaterialPage({...large,total:'1,40M'},context));
});
test('un filtro nuevo y los saldos anteriores en distinto orden no superan la comprobación',()=>{
  const old={label:'Madera',rows:[['2','100','20/h'],['1','2000','5/h']]};
  const batch={...context,switched:true,previous:old};
  assert.throws(()=>visibleMaterialPage(report,batch));
  assert.throws(()=>visibleMaterialPage(report,{...batch,previous:null}));
  old.rows[0][1]='101';
  assert.equal(visibleMaterialPage(report,batch).cities.length,2);
});
test('una tabla incompleta, sin renovar o con controles incorrectos no entra al registro',()=>{
  for (const patch of [{rows:[report.rows[0]]},{rows:[report.rows[0],report.rows[0]]},
    {rows:[['3','2000','100/h','60/h'],report.rows[1]]},{transit:null},{total:'2100'}])
    assert.throws(()=>visibleMaterialPage({...report,...patch},context));
  for (const patch of [{requested:'wood'},{settled:false},{cityIds:['1','1']}])
    assert.throws(()=>visibleMaterialPage(report,{...context,...patch}));
});
test('la hora de pantalla es independiente de la hora acreditada del dato',()=>{
  assert.equal(clockUTC(clock),time);
  assert.equal(clockUTC('01.07.2026 00:30:00 CEST'),'2026-06-30T22:30:00Z');
  assert.throws(()=>clockUTC('31.02.2026 12:00:00 CET'));
  assert.throws(()=>clockUTC('19.01.2026 10:30:00'));
  const earlier='2026-01-19T09:10:00Z';
  assert.throws(()=>visibleMaterialPage(report,{...context,recordedAt:earlier}));
  assert.throws(()=>visibleMaterialPage(report,{...context,observedAt:'2026-01-19T09:31:00Z'}));
  const p=visibleMaterialPage(report,{...context,observedAt:earlier});
  assert.equal(p.cities[0].field_times['stocks.wine'],earlier);
});
