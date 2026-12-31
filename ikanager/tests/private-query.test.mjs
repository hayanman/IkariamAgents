import test from 'node:test';
import assert from 'node:assert/strict';
import {sampleHost} from '../examples/private-consult.mjs';
import {consultOperation,queryTool,madridStamp} from '../src/private-query.mjs';
import {fixtures} from '../examples/managed-fixture.mjs';
import {laboratory} from '../examples/managed-lab.mjs';
import {sqliteAdapter} from './managed-db.mjs';

const host=sampleHost();
const args={operacion:'V-001'};
const ask=(params={},session=host)=>consultOperation(session,{...args,...params});
const phases=['pendiente','transito','entrega'];
const input=JSON.stringify(host.fixture);
test('P09 · solo se anuncia una consulta de lectura sin ámbitos editables',()=>{
  assert.equal(queryTool.name,'consultar_operacion');
  assert.equal(queryTool.annotations.readOnlyHint,true);
  assert.equal(queryTool.annotations.destructiveHint,false);
  assert.equal(queryTool.inputSchema.additionalProperties,false);
  assert.deepEqual(Object.keys(queryTool.inputSchema.properties),['operacion','fase','corte','vista']);
});
for(const fase of phases)test('P09 · la referencia conserva todas las cifras y horas · '+fase,async()=>{
  const summary=await ask({fase});
  const {evidencia,...detail}=await ask({operacion:summary.referencia,corte:summary.corte,vista:'detalle'},sampleHost());
  assert.deepEqual(detail,summary);
  assert.equal(summary.operacion,'V-001');
  assert.equal(summary.ruta,'A → B');
  assert.equal(summary.vino,240);
  assert.equal(summary.madrid,madridStamp(summary.instante));
  assert.equal(summary.codigo,summary.corte.slice(0,7));
  assert.equal(evidencia.lecturas.length,4);
  assert.equal(evidencia.lecturas[0].observedAt,'2026-03-01T07:59:53Z');
  assert.equal(evidencia.lecturas[0].recordedAt,'2026-03-01T08:00:00Z');
  assert.doesNotMatch(JSON.stringify(summary),/accountId|journal|seq|requestId|\.sqlite|ik_heads|worldId|checksum|entries|credential|\/export/);
});
test('P09 · autorización en cada apertura incluso al compartir un corte válido',async()=>{
  let authorized=true,reads=0;
  const session={...host,authorize:()=>authorized,read:()=>{reads++;return host.read();}};
  const summary=await ask({},session);
  authorized=false;
  assert.equal(await ask({operacion:summary.referencia,corte:summary.corte},session),null);
  assert.equal(await ask({operacion:'V-002'},session),null);
  assert.equal(reads,1);
});
test('P09 · rechazar toda suplantación de ámbito, reloj, formato y cuota de detalle',async()=>{
  for(const params of [null,{},[],{operacion:3},{...args,cuenta:'demo'},{...args,scope:{}},{...args,fecha:'ahora'},
    {...args,operacion:'V-002'},{...args,fase:'antigua'},{...args,vista:'diario'},{...args,corte:'x'.repeat(81)},
    JSON.parse('{"operacion":"V-001","__proto__":{}}')])
    assert.equal(await consultOperation(host,params),null);
});
test('P09 · el diario de ensayo y los recibos permanecen intactos',async t=>{
  const db=sqliteAdapter();t.after(()=>db.close());
  const lab=laboratory(db,fixtures());
  for(const action of ['start','plan','retry','attempt','prepare-race','a','restore','seal'])await lab.run(action);
  const before=await lab.read();
  const total=()=>db.raw.prepare('SELECT total_changes() AS n').get().n;
  const count=total();
  for(const fase of phases)assert.deepEqual(await ask({fase},{...host,read:()=>lab.read()}),await ask({fase}));
  assert.deepEqual(await lab.read(),before);
  assert.equal(total(),count);
});
test('P09 · diario distinto, archivo, bloqueo ausente o compromisos alterados impiden mostrar saldos',async()=>{
  for(const mutate of [s=>s.copy.checksum='otro',s=>s.archive=true,s=>s.readOnly=false,
    s=>s.holds[0].cargo.wine++,s=>s.copy.sequence++,s=>s.version++]){
    const current=host.read();mutate(current);
    assert.equal(await ask({},{...host,read:()=>current}),null);
  }
  assert.equal(await ask({},{...host,read:()=>{throw Error('interno');}}),null);
});
test('P10 · tras incorporar la recepción, el enlace previo sigue mostrando la salida sin recepción',async()=>{
  const active=structuredClone(host.fixture);
  const received=active.cards.pop();
  const session={...host,fixture:active};
  const before=await ask({fase:'transito'},session);
  assert.equal(before.entregas,0);
  assert.equal(before.salidaAcreditada,true);
  active.cards.push(received);
  const after=await ask({fase:'entrega'},session);
  assert.equal(after.entregas,1);
  assert.notEqual(after.corte,before.corte);
  assert.equal(after.protegido.vino,0);
  const {evidencia,...old}=await ask({corte:before.corte,vista:'detalle'},session);
  assert.deepEqual(old,before);
  assert.equal(evidencia.hechos.some(e=>e.kind==='receipt'),false);
  assert.equal(old.protegido.vino,240);
  assert.equal(await ask({corte:before.corte,fase:'entrega'},session),null);
});
test('P10 · un corte ambiguo o incompatible nunca selecciona la última vista',async()=>{
  const fixture=structuredClone(host.fixture);
  fixture.cards.push(fixture.cards[0]);
  assert.equal(await ask({},{...host,fixture}),null);
  fixture.cards.pop();
  fixture.cards[0].detail.cutId=fixture.cards[1].summary.cut.id;
  assert.equal(await ask({},{...host,fixture}),null);
  assert.equal(await ask({corte:'desconocido'}),null);
});
test('P11 · Madrid en invierno, en verano y a ambos lados del cambio de hora',()=>{
  for(const [stamp,expected] of [
    ['2026-03-01T08:01:30Z','01/03/2026 · 09:01:30'],
    ['2026-07-01T08:01:30Z','01/07/2026 · 10:01:30'],
    ['2026-03-29T00:59:59Z','29/03/2026 · 01:59:59'],
    ['2026-03-29T01:00:00Z','29/03/2026 · 03:00:00'],
    ['2026-10-25T00:30:00Z','25/10/2026 · 02:30:00'],
    ['2026-10-25T01:30:00Z','25/10/2026 · 02:30:00']])assert.equal(madridStamp(stamp),expected);
});
test('P12 · un intento sin vínculo protege tres recursos',async()=>{
  const r=await ask();
  assert.equal(r.estado,'Resultado desconocido');
  assert.equal(r.salidaAcreditada,false);
  assert.equal(r.entregas,0);
  assert.deepEqual(r.protegido,{vino:240,huecos:240,mercantes:1});
  assert.match(r.siguiente,/Identifica el movimiento.*No repitas/);
});
test('P12 · la salida todavía requiere comprobar la recepción',async()=>{
  const r=await ask({fase:'transito'});
  assert.equal(r.estado,'En tránsito');
  assert.equal(r.salidaAcreditada,true);
  assert.equal(r.entregas,0);
  assert.match(r.siguiente,/Comprueba la recepción/);
});
test('P12 · recepción única con saldo antiguo sin inferir un barco libre',async()=>{
  const r=await ask({fase:'entrega',vista:'detalle'});
  assert.equal(r.estado,'Entrega acreditada');
  assert.equal(r.entregas,1);
  assert.equal(r.lecturasVigentes,false);
  assert.equal(r.mercanteLibreAcreditado,false);
  assert.equal(r.evidencia.ajustes.received.wine,240);
  assert.deepEqual(r.protegido,{vino:0,huecos:0,mercantes:0});
  assert.match(r.siguiente,/Renueva las lecturas/);
  assert.equal(input,JSON.stringify(host.fixture));
});
