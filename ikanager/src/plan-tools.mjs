// Herramientas de ensayo. El anfitrión decide el propietario y la autorización.
import {supplyKey} from './supply-store.mjs';
const id={type:'string',pattern:supplyKey.source};
const num=(minimum,maximum)=>({type:'integer',minimum,maximum});
const choices=(...values)=>({type:'string',enum:values});
const form=(properties,required)=>({type:'object',properties,required,additionalProperties:false});
const list=(items,maxItems)=>({type:'array',minItems:1,maxItems,items});
const plan={...id,description:'Nombre de un escenario ficticio independiente. Los nombres demo- son de solo lectura.'};
const segundo={...num(0,86400),description:'Segundo simulado desde las 09:00 de Madrid. Si se omite se conserva el último instante.'};
const common={plan,clave:{...id,description:'Clave única de la petición. Para repetirla usa exactamente los mismos datos, versión y clave.'},
  version:{...num(0,63),description:'Versión del plan antes del cambio. Cero al crearlo.'},segundo};
const required=['plan','clave','version'];
const material=choices('vino','marmol','azufre');
const order=form({operacion:id,material,cantidad:num(1,10000000),motivo:choices('taberna','obra','militar'),
  prioridad:num(1,100)},['operacion','cantidad','motivo','prioridad']);
const proof=form({id,tipo:choices('vinculo','barco_libre','salida','debito','recepcion'),
  fuente:choices('cotejo','flota','puerto','movimientos','ciudades'),observada:segundo,ocurrida:segundo,
  operacion:id,movimiento:id,material,origen:choices('A','C'),destino:choices('B','D'),cantidad:num(1,10000000)},
  ['id','tipo','fuente','observada']);
function tool(name,title,description,inputSchema,readOnlyHint=false){
  return {name,title,description,inputSchema,annotations:{
    readOnlyHint,destructiveHint:false,idempotentHint:true,openWorldHint:false}};
}
export const planTools=[
  tool('consultar_plan','Consultar un plan de ensayo y sus recibos',
    'Consulta las reservas, avisos y efectos acreditados del plan de Ikanager. Omite version para el último estado o fíjala para un recibo histórico. Ejemplo demo-reserva. Incluye el enlace de detalle. No representa V-001 ni inventario real.',
    form({plan,version:num(1,64),segundo},['plan']),true),
  tool('reservar_propuesta','Reservar vino o resolver una ronda ficticia',
    'Solo ante una petición de reserva interna de ensayo. Elige un único camino. Para una alternativa de comparar_envios usa propuesta con su id completo, la captura concreta y los mismos parámetros de comparación. Para una ronda envía juntas las solicitudes conocidas. Para revalidar una aplazada indica su operación en revalidar. Cada plan abre un escenario independiente. Nunca envía ni ejecuta órdenes.',
    form({...common,captura:id,propuesta:{type:'string',pattern:'^CV-[a-f0-9]{20}-(ahora|llegada|espera)$'},
      horas:num(1,168),viajeMin:num(1,1440),esperaMin:num(0,1440),avanceMin:num(0,1440),
      solicitudes:list(order,8),modo:choices('paz','guerra'),revalidar:id},required)),
  tool('declarar_envio','Registrar un aviso manual de ensayo',
    'Solo si el usuario declara un envío ficticio. Si falta operacion, registra el aviso sin atribuirlo y pide identificar el viaje. Para asociar un aviso previo indica su clave en aviso y la operacion. El aviso por sí solo no acredita salida ni entrega. Nunca accede al juego.',
    form({...common,operacion:id,aviso:id,captura:id},required)),
  tool('registrar_evidencia','Conciliar pruebas de un envío ficticio',
    'Solo registra pruebas de ensayo aportadas explícitamente. No deduzcas un hecho de un aviso. Usa vinculo con fuente cotejo, operacion y movimiento. Para barco_libre usa flota y operacion. Para salida, debito o recepcion aporta movimiento, origen, destino, material, cantidad y la fuente compatible. observada es el segundo de observación y ocurrida es opcional. Conserva los desacuerdos.',
    form({...common,pruebas:list(proof,10)},[...required,'pruebas']))
];

const messages={
  acceso_denegado:[403,'Plan no disponible con este acceso.'],
  plan_no_disponible:[404,'No se ha encontrado el plan o la versión solicitada.'],
  diario_incoherente:[503,'No se ha podido comprobar el historial. No se muestran saldos.'],
  plan_iniciado:[409,'Este plan ya tiene una apertura. Consulta el recibo o revalida una solicitud aplazada.'],
  version_desactualizada:[409,'Ha cambiado la versión del plan. Consulta la actual antes de decidir.'],
  clave_reutilizada:[409,'La clave ya identifica otra petición. El recibo original se conserva.'],
  prueba_reutilizada:[409,'La fuente ya registró otro contenido con ese identificador de prueba.'],
  operacion_repetida:[409,'Se ha repetido una operación o su estado ya cambió.'],
  no_aplazada:[409,'Solo se puede revalidar una solicitud aplazada.'],
  prueba_incompatible:[400,'Revisa el tipo de prueba, la fuente y el instante.'],
  falta_aviso:[409,'Identifica el aviso manual de este viaje antes de vincular pruebas.'],
  aviso_incompatible:[409,'Revisa el aviso pendiente y la operación. No se ha repetido la declaración.'],
  reloj_anterior:[409,'El instante no puede ser anterior a la versión que se consulta.'],
  revisar_traslados:[409,'Aclara los viajes declarados antes de reconsiderar recursos.'],
  lectura_incompleta:[409,'Faltan datos o hay traslados sin aclarar.'],
  lectura_caducada:[409,'La lectura ha vencido. Repite la comparación con datos vigentes.'],
  recalcular:[409,'No coincide la propuesta o es una hipótesis. Recalcula antes de reservar.'],
  captura_no_disponible:[404,'No existe esa captura.'],
  entrada_invalida:[400,'Revisa los nombres, campos, unidades y valores de la petición.']
};
export function planProblem(error){
  const [status,message]=Object.hasOwn(messages,error?.message)?messages[error.message]:
    [503,'No se pudo verificar el cambio. Consulta el recibo antes de reintentar.'];
  return {status,message};
}
