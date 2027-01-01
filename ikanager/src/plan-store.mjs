// Registro lineal por propietario y plan. La base guarda la petición canónica,
// el corte de apertura y cada hecho. Una escritura confirma su cabecera en el mismo lote.
import {supplyHash,supplyCheck,supplyNum,supplyStore,shape} from './supply-store.mjs';
import {compareSupply} from './supply-comparison.mjs';
import {planId,planJson,planOpening,startPlan,allocatePlan,revalidatePlan,noticePlan,addProofs,planView} from './plan-engine.mjs';

const core=['plan','clave','version','segundo'];
const comparison=['horas','viajeMin','esperaMin','avanceMin'];
const actions={
  reservar_propuesta:[...core,'captura','propuesta',...comparison,'solicitudes','modo','revalidar'],
  declarar_envio:[...core,'operacion','aviso','captura'],
  registrar_evidencia:[...core,'pruebas'],
  consultar_plan:['plan','version','segundo']
};
const has=(x,key)=>Object.hasOwn(x,key);
const maxVersion=64;
function validate(action,args){
  supplyCheck(has(actions,action));
  shape(args,actions[action]);
  planId(args.plan);
  if(action==='consultar_plan'){
    if(has(args,'version'))supplyNum(args.version,1,maxVersion);
  }else{
    planId(args.clave);
    supplyNum(args.version,0,maxVersion-1);
  }
  if(has(args,'segundo'))supplyNum(args.segundo,0,86400);
  if(has(args,'captura'))supplyCheck(planId(args.captura)!=='ultima');
  if(action==='reservar_propuesta'){
    const variants=['propuesta','solicitudes','revalidar'].filter(k=>has(args,k));
    supplyCheck(variants.length===1);
    const only=args.propuesta!==undefined?['captura','propuesta',...comparison]:
      args.solicitudes!==undefined?['captura','modo','solicitudes']:['revalidar'];
    shape(args,[...core,...only]);
    if(has(args,'modo'))supplyCheck(['paz','guerra'].includes(args.modo));
  }
  if(action==='declarar_envio'&&has(args,'captura'))supplyCheck(args.version===0);
}

// La cuenta procede exclusivamente del anfitrión. Las demostraciones compartidas dentro
// del sitio privado son de consulta para el usuario y el servicio solo escribe en ellas.
async function context(host,plan,write) {
  const demo=plan.startsWith('demo-');
  const person=typeof host?.user==='string'&&host.user.length>0;
  supplyCheck(person||host?.service===true,'acceso_denegado');
  if(demo){
    supplyCheck(!write||host.service===true,'acceso_denegado');
    return {owner:'ensayo',actor:'ensayo'};
  }
  supplyCheck(person&&host.service!==true,'acceso_denegado');
  return {owner:await supplyHash(['plan.user.v1',host.user]),actor:'titular'};
}
const hashStep=(owner,plan,n,prior,body)=>supplyHash(['plan.1',owner,plan,n,prior,body]);
async function history(db,owner,plan){
  const [head,steps]=await db.batch([
    db.prepare('SELECT seq,digest FROM h45_heads WHERE owner=? AND plan=?').bind(owner,plan),
    db.prepare('SELECT * FROM h45_steps WHERE owner=? AND plan=? ORDER BY seq').bind(owner,plan)
  ]);
  const rows=steps.results,tip=head.results[0];
  const verify=x=>supplyCheck(x,'diario_incoherente');
  verify(rows.length<=maxVersion&&(tip?tip.seq===rows.length&&tip.digest===rows.at(-1)?.digest:!rows.length));
  let prev='-',last=0;
  await Promise.all(rows.map(async(r,i)=>{
    verify(r.seq===i+1&&r.previous===(i?rows[i-1].digest:'-')&&r.verified===1);
    verify(r.digest===await hashStep(owner,plan,r.seq,r.previous,r.body));
  }));
  for(const [i,row] of rows.entries()){
    const data=JSON.parse(row.body),a=data.args;
    verify(data.time>=last&&a.plan===plan&&a.clave===row.request_id&&a.version===i&&row.previous===prev);
    row.data=data;
    prev=row.digest;last=data.time;
  }
  return rows;
}

async function commit(db,owner,entry,prior){
  const {plan,clave,version}=entry.args;
  const n=version+1,body=planJson(entry),digest=await hashStep(owner,plan,n,prior,body);
  const items=[
    db.prepare(`INSERT INTO h45_steps(owner,plan,seq,request_id,body,previous,digest,verified)
      VALUES (?,?,?,?,?,?,?,CASE WHEN COALESCE(
        (SELECT digest FROM h45_heads WHERE owner=? AND plan=?),'-')=? THEN 1 ELSE 0 END)`)
      .bind(owner,plan,n,clave,body,prior,digest,owner,plan,prior),
    db.prepare(`INSERT INTO h45_heads(owner,plan,seq,digest) VALUES(?,?,?,?)
      ON CONFLICT(owner,plan) DO UPDATE SET seq=excluded.seq,digest=excluded.digest`)
      .bind(owner,plan,n,digest),
    db.prepare('SELECT saved_at FROM h45_steps WHERE owner=? AND plan=? AND seq=?').bind(owner,plan,n)
  ];
  const result=await db.batch(items);
  return {seq:n,data:entry,digest,saved_at:result[2].results[0].saved_at};
}

async function prepare(db,rows,action,args,actor) {
  const last=rows.at(-1)?.data.time??0;
  const t=args.segundo??(args.avanceMin!==undefined?supplyNum(args.avanceMin,0,1440)*60:last);
  supplyCheck(t>=last,'reloj_anterior');
  const entry={action,args,time:t,actor};
  if(!rows.length){
    supplyCheck(action==='reservar_propuesta'&&!has(args,'revalidar')||
      action==='declarar_envio'&&!has(args,'operacion')&&!has(args,'aviso'),'plan_no_disponible');
    const capture=args.captura??'inicial';
    const r=capture==='materiales'?capture:(await supplyStore(db).read(capture))[0];
    entry.base=planOpening(r,args.modo??'paz');
    if(has(args,'propuesta')){
      const params=Object.fromEntries(comparison.filter(k=>has(args,k)).map(k=>[k,args[k]]));
      supplyCheck(capture!=='materiales'&&t===(params.avanceMin??0)*60,'recalcular');
      const p=await compareSupply(r,params);
      const option=p.alternativas.find(x=>x.id===args.propuesta);
      supplyCheck(option?.estado==='viable'&&!option.hipotesis&&!option.renovarAntesDeSalir,'recalcular');
      entry.order={operacion:'Vino-1',cantidad:option.carga,material:'vino',motivo:'taberna',prioridad:90};
    }
  }else if(action==='reservar_propuesta')supplyCheck(has(args,'revalidar'),'plan_iniciado');
  return entry;
}

function apply(s,e){
  const {action,args:a,time:t,actor}=e;
  if(action==='declarar_envio'){
    noticePlan(s,a,t,actor);
    return {aviso:a.aviso??a.clave};
  }
  if(action==='registrar_evidencia')return addProofs(s,a.pruebas,t);
  supplyCheck(action==='reservar_propuesta','diario_incoherente');
  return {decisiones:has(a,'revalidar')?revalidatePlan(s,a.revalidar,t):allocatePlan(s,e.order?[e.order]:a.solicitudes,t)};
}
function reopen(rows){
  const state=startPlan(rows[0].data.base);
  let result;
  for(const r of rows)result=apply(state,r.data);
  return {state,result};
}
function receipt(rows,state,result,second) {
  const r=rows.at(-1),e=r.data,a=e.args;
  const t=second??e.time;
  supplyCheck(t>=e.time,'reloj_anterior');
  const url='/planes?plan='+a.plan;
  return {ensayo:true,plan:a.plan,version:r.seq,segundo:t,recibo:'PL-'+r.digest.slice(0,20),
    clave:a.clave,accion:e.action,guardadoUTC:r.saved_at,autor:e.actor,propuesta:rows[0].data.args.propuesta??null,
    ...result,...planView(state,t),rutaDetalle:url+'&version='+r.seq+'&segundo='+t,rutaActual:url,
    historial:rows.map(x=>({version:x.seq,accion:x.data.action,clave:x.data.args.clave,
      segundo:x.data.time,recibo:'PL-'+x.digest.slice(0,20)}))};
}
function duplicate(rows,action,args) {
  const found=rows.find(x=>x.request_id===args.clave);
  if(!found)return null;
  supplyCheck(found.data.action===action&&planJson(found.data.args)===planJson(args),'clave_reutilizada');
  const cut=rows.slice(0,found.seq);
  const {state,result}=reopen(cut);
  return receipt(cut,state,result);
}

export async function planService(db,action,input,host) {
  const write=action!=='consultar_plan';
  const args=structuredClone(input);
  validate(action,args);
  const {owner,actor}=await context(host,args.plan,write);
  const rows=await history(db,owner,args.plan);
  if(!write){
    const n=args.version??rows.length;
    supplyCheck(n>0&&n<=rows.length,'plan_no_disponible');
    const cut=rows.slice(0,n);
    const {state,result}=reopen(cut);
    return receipt(cut,state,result,args.segundo);
  }
  const known=duplicate(rows,action,args);
  if(known)return known;
  supplyCheck(args.version===rows.length,'version_desactualizada');
  const entry=await prepare(db,rows,action,args,actor);
  const state=rows.length?reopen(rows).state:startPlan(entry.base);
  const result=apply(state,entry);
  let saved;
  try {saved=await commit(db,owner,entry,rows.at(-1)?.digest??'-');}
  catch(err){
    // Una respuesta perdida o un competidor pueden haber confirmado la misma clave.
    const now=await history(db,owner,args.plan);
    const retry=duplicate(now,action,args);
    if(retry)return retry;
    if(now.length!==rows.length)throw Error('version_desactualizada');
    throw err;
  }
  return receipt([...rows,saved],state,result);
}
