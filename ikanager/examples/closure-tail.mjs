// Experimento en memoria. Solo para entradas de un plan de ensayo ya autorizado.
// El control externo se entrega por separado y fija ámbito, secuencia y huella final.
import {startPlan,planView,allocatePlan,noticePlan,addProofs,revalidatePlan,planJson} from '../src/plan-engine.mjs';
import {supplyHash,supplyCheck} from '../src/supply-store.mjs';

const check=x=>supplyCheck(x,'corte_no_verificado');
async function advance(snapshot,events,head){
  const copy=structuredClone(snapshot);
  const {owner,plan}=head;
  check(copy.owner===owner&&copy.plan===plan&&head.seq<=64);
  for(const row of events){
    const {seq,previous,body,digest}=row;
    check(seq===copy.seq+1&&previous===copy.digest&&row.plan===plan&&row.owner===owner&&row.verified===1);
    check(digest===await supplyHash(['plan.1',owner,plan,seq,previous,body]));
    const {action,args:a,time:t,base,actor,order}=JSON.parse(body);
    check(t>=copy.time&&a.plan===plan&&a.version===copy.seq&&a.clave===row.request_id);
    if(seq===1)copy.state=startPlan(base);
    switch(action){
      case 'declarar_envio':noticePlan(copy.state,a,t,actor);break;
      case 'registrar_evidencia':addProofs(copy.state,a.pruebas,t);break;
      case 'reservar_propuesta':
        if(Object.hasOwn(a,'revalidar'))revalidatePlan(copy.state,a.revalidar,t);
        else allocatePlan(copy.state,order?[order]:a.solicitudes,t);
        break;
      default:throw Error('tipo_incorrecto');
    }
    Object.assign(copy,{seq,digest,time:t});
  }
  check(copy.seq===head.seq&&copy.digest===head.digest);
  return copy;
}
export async function savePoint(rows,head){
  check(rows.length>0&&rows.length<=64);
  const {owner,plan}=head;
  const snapshot=await advance({owner,plan,seq:0,digest:'-',time:0},rows,head);
  const text=planJson(snapshot);
  return {text,control:await supplyHash(['point.1',text])};
}
export async function queryPoint(text,control,changes,head,second){
  check(await supplyHash(['point.1',text])===control);
  const next=await advance(JSON.parse(text),changes,head);
  check(Number.isSafeInteger(second)&&second>=next.time&&second<=86400);
  return planView(next.state,second);
}
