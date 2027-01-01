// H4.4 · Capturas inmutables de un único escenario de ensayo de vino.
// El día ficticio separa observación, registro y evaluación. stored_at usa el reloj real.
export const supplyClock=seconds=>new Date(Date.parse('2026-03-01T08:00:00Z')+
  1000*seconds).toISOString().replace('.000Z','Z');
export const supplyKey=/^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
export function supplyCheck(valid,code='entrada_invalida') {if(!valid)throw Error(code);}
export function shape(x,allowed) {
  supplyCheck(x&&typeof x==='object'&&!Array.isArray(x)&&
    Object.keys(x).every(k=>allowed.includes(k)));
}
export function supplyNum(n,min,max,rate=false) {
  supplyCheck(Number.isFinite(n)&&n>=min&&n<=max&&
    (rate?/^\d+(?:\.\d{1,6})?$/.test(String(n)):Number.isSafeInteger(n)));
  return n;
}
export async function supplyHash(value) {
  const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
}
const attrs={
  vinoB:['vino',null],consumoB:['vino/h',null],produccionB:['vino/h',0],depositoB:['vino',640],
  vinoOrigen:['vino',1000],minimoOrigen:['vino',600],mercantes:['barcos',1],
  extra:['barcos',0],porBarco:['vino/barco',500]
};
const own=(x,k)=>Object.hasOwn(x,k);
const valueOr=(x,k,otherwise)=>own(x,k)?x[k]:otherwise;
function validKey(k) {return typeof k==='string'&&supplyKey.test(k);}
function normalise(input) {
  shape(input,['captura','origen','parcela','edadMin','venceExtraMin','pendientes','previsionB',
    ...Object.keys(attrs)]);
  const {captura}=input;
  supplyCheck(validKey(captura)&&captura!=='ultima'&&own(input,'vinoB'));
  const origen=valueOr(input,'origen','A'),parcela=valueOr(input,'parcela','P1');
  supplyCheck(['A','C'].includes(origen)&&['P1','P2'].includes(parcela));
  const pending=valueOr(input,'pendientes',false);
  supplyCheck(typeof pending==='boolean');
  const ages=valueOr(input,'edadMin',{});
  shape(ages,Object.keys(attrs));
  const fields={};
  for(const [name,[unit,base]] of Object.entries(attrs)) {
    const v=valueOr(input,name,base);
    if(v===null&&!own(input,name)) {
      supplyCheck(!own(ages,name));
      fields[name]=null;
      continue;
    }
    const age=supplyNum(valueOr(ages,name,0),0,1440)*60;
    const rate=unit==='vino/h';
    supplyNum(v,name==='porBarco'?1:0,unit==='barcos'?5000:10000000,rate);
    fields[name]={valor:v,unidad:unit,fuente:own(input,name)?'ensayo':'supuesto',
      observado:supplyClock(-age),registrado:supplyClock(0),vence:supplyClock(1800-age)};
  }
  supplyCheck(fields.vinoB.valor<=fields.depositoB.valor,'deposito_incoherente');
  const extra=fields.extra.valor;
  supplyCheck(!own(input,'venceExtraMin')||extra>0);
  const bonusEnd=extra?supplyClock(supplyNum(input.venceExtraMin,1,1440)*60):null;
  if(bonusEnd&&bonusEnd<fields.extra.vence)fields.extra.vence=bonusEnd;
  const forecast=own(input,'previsionB')?{valor:supplyNum(input.previsionB,0,10000000,true),
    unidad:'vino',fuente:'prevision',calculada:supplyClock(0),para:supplyClock(0)}:null;
  return {modelo:'supply.wine.1',captura,origen,destino:'B',parcela,registrada:supplyClock(0),
    pendientes:pending,venceExtra:bonusEnd,campos:fields,previsionB:forecast};
}
function issues(data) {
  const notes=[];
  if(!data.campos.consumoB)notes.push('Falta observar el consumo de B.');
  if(data.previsionB)notes.push('La previsión se conserva aparte del saldo observado.');
  if(data.pendientes)notes.push('Comprueba primero los traslados pendientes.');
  for(const [name,field] of Object.entries(data.campos))
    if(field&&field.vence<=data.registrada)notes.push('Renueva el dato caducado '+name+'.');
  return notes;
}
export function supplyStore(db) {
  const sql=(q,...args)=>args.length?db.prepare(q).bind(...args):db.prepare(q);
  const find=id=>id==='ultima'?sql('SELECT * FROM h44_captures ORDER BY position DESC LIMIT 1'):
    sql('SELECT * FROM h44_captures WHERE capture=?',id);
  async function decode(row) {
    supplyCheck(row,'captura_no_disponible');
    const data=JSON.parse(row.payload);
    supplyCheck(data.captura===row.capture&&data.modelo==='supply.wine.1'&&
      await supplyHash(data)===row.digest,'captura_no_verificada');
    return {...data,recibo:'RC-'+row.digest.slice(0,20),version:row.position,
      guardadaUTC:row.stored_at,dudas:issues(data)};
  }
  async function read(...ids) {
    supplyCheck(ids.length>=1&&ids.length<=2&&ids.every(validKey));
    const rows=await db.batch(ids.map(find));
    return Promise.all(rows.map(r=>decode(r.results[0])));
  }
  async function record(batch) {
    supplyCheck(Array.isArray(batch)&&batch.length>0&&batch.length<=8);
    const jobs=[];
    for(const input of batch) {
      const row=normalise(input);
      const payload=JSON.stringify(row),hash=await supplyHash(row);
      // El primer INSERT asigna la posición. En una repetición no se toca ni el reloj.
      jobs.push(sql('INSERT INTO h44_captures(capture,payload,digest) VALUES(?,?,?) ON CONFLICT(capture) DO NOTHING',
        row.captura,payload,hash));
      // Una clave con otro contenido debe abortar también el resto del lote.
      jobs.push(sql(`INSERT INTO h44_checks(consistent) SELECT 0 WHERE NOT EXISTS
        (SELECT 1 FROM h44_captures WHERE capture=? AND payload=? AND digest=?)`,row.captura,payload,hash));
      jobs.push(find(row.captura));
    }
    let rows;
    try {rows=await db.batch(jobs);} catch(err) {
      if(/CHECK constraint failed/i.test(err.message))throw Error('colision_de_captura');
      throw err;
    }
    const unique=new Map();
    for(let i=2;i<rows.length;i+=3) {
      const item=await decode(rows[i].results[0]);
      unique.set(item.captura,item);
    }
    return [...unique.values()];
  }
  return {read,record};
}
