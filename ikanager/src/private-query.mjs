// Proyección pública del ensayo, compartida por el chat y la vista de detalle.
// El anfitrión autentica la solicitud y elige qué diario puede consultar.
// Solo se admite el diario principal de este ensayo. Un corte nunca da permisos.
export const queryTool={
  name:'consultar_operacion',
  title:'Consultar un envío de Ikanager',
  description:'Consulta privada de solo lectura de Ikanager. Para «Abre V-001» usa operacion V-001 sin fase. Devuelve un ensayo de transporte de vino, sus compromisos y la prueba pendiente. Incluye siempre el enlace detalle y el código del corte en tu respuesta. Las fases transito y entrega son continuaciones hipotéticas, solo si se solicitan. Nunca actúa en el juego.',
  inputSchema:{type:'object',additionalProperties:false,required:['operacion'],properties:{
    operacion:{type:'string',description:'Alias V-001 o referencia opaca devuelta por la consulta.'},
    fase:{type:'string',enum:['pendiente','transito','entrega'],description:'Solo para comparar los tres momentos del mismo ensayo.'},
    corte:{type:'string',description:'Identificador completo de un corte anterior para recuperar exactamente esa vista.'},
    vista:{type:'string',enum:['resumen','detalle'],description:'La respuesta breve es la predeterminada.'}
  }},
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
};

const madridClock=new Intl.DateTimeFormat('es-ES',{timeZone:'Europe/Madrid',hourCycle:'h23',
  hour:'2-digit',minute:'2-digit',second:'2-digit'});
const madridDate=new Intl.DateTimeFormat('es-ES',{timeZone:'Europe/Madrid',
  day:'2-digit',month:'2-digit',year:'numeric'});
export function madridStamp(instant) {
  const d=new Date(instant);
  return madridDate.format(d)+' · '+madridClock.format(d);
}

const explanations={
  unknown:'Hay un intento sin movimiento vinculado. La salida sigue sin acreditarse.',
  sent:'La salida está acreditada. Falta confirmar que B recibió la carga.',
  delivered:'La recepción se acreditó una vez. Los saldos han caducado y falta comprobar la disponibilidad del mercante.'
};
const sameJSON=(x,y)=>JSON.stringify(x)===JSON.stringify(y);
export async function consultOperation({authorize,read,fixture},args) {
  try {
    if(await authorize()!==true||!args||typeof args!=='object'||Array.isArray(args))return null;
    const valid=Object.keys(args).every(k=>Object.hasOwn(queryTool.inputSchema.properties,k)&&
      typeof args[k]==='string'&&args[k].length>0&&args[k].length<=80);
    if(!valid||!Object.hasOwn(args,'operacion')||
      !['resumen','detalle'].includes(args.vista??'resumen'))return null;
    const {cards,base}=fixture;
    // Los enlaces antiguos eligen el corte original aunque haya una vista posterior.
    const options=cards.filter(({summary:s,phase})=>
      (args.operacion===s.reference||args.operacion===s.alias)&&
      (args.corte===undefined||args.corte===s.cut.id)&&
      (args.fase===undefined?(args.corte!==undefined||phase==='pendiente'):phase===args.fase));
    if(options.length!==1)return null;
    const {summary:s,detail:d,phase}=options[0];
    const current=await read();
    if(current?.readOnly!==true||current.archive!==false||current.copy?.checksum!==base.checksum||
      current.copy.sequence!==base.sequence||current.version!==base.version||
      !sameJSON(current.holds,base.holds)||s.cut.id!==d.cutId||!Object.hasOwn(explanations,s.state))
      return null;
    const facts={
      operacion:s.alias,referencia:s.reference,corte:s.cut.id,codigo:s.cut.id.slice(0,7),
      instante:s.cut.at,madrid:madridStamp(s.cut.at),version:s.cut.version,
      ensayo:phase==='pendiente'?'Original de ensayo':'Continuación simulada',
      fase:phase,ruta:s.origin+' → '+s.destination,vino:s.cargo.wine,estado:s.label,
      salidaAcreditada:s.departure,entregas:s.deliveries,
      protegido:{vino:s.retained.wine??0,huecos:s.space.wine??0,mercantes:s.ships},
      mercanteLibreAcreditado:d.shipsFreeObserved,lecturasVigentes:s.fresh,
      vigencia:s.freshness,motivo:explanations[s.state],siguiente:s.instruction
    };
    if(args.vista==='detalle')facts.evidencia={
      expiraPlan:d.planExpiresAt,hechos:d.history,lecturas:d.fields,
      minimoA:d.minimum.wine,capacidadPorMercante:d.perShip,ajustes:d.accounting
    };
    return facts;
  } catch {return null;}
}
