// Los tres puntos de entrada comparten el ámbito privado de ensayo.
// Los datos propios del juego, los destinos libres y las órdenes no forman parte del contrato.
import {supplyKey,supplyStore,supplyCheck,shape} from './supply-store.mjs';
import {madridStamp} from './private-query.mjs';
import {compareSupply,wineOutlook} from './supply-comparison.mjs';

const keySpec={type:'string',pattern:supplyKey.source};
const num=(minimum,maximum)=>({type:'integer',minimum,maximum});
const stock=num(0,10000000),rate={type:'number',minimum:0,maximum:10000000};
const inputs={vinoB:stock,consumoB:rate,produccionB:rate,depositoB:stock,vinoOrigen:stock,
  minimoOrigen:stock,mercantes:num(0,5000),extra:num(0,5000),porBarco:num(1,10000000)};
const object=(properties,required=[])=>({type:'object',properties,additionalProperties:false,required});
const item=object({captura:keySpec,origen:{type:'string',enum:['A','C']},parcela:{type:'string',enum:['P1','P2']},
  ...inputs,edadMin:object(Object.fromEntries(Object.keys(inputs).map(k=>[k,num(0,1440)]))),
  pendientes:{type:'boolean'},venceExtraMin:num(1,1440),previsionB:rate},['captura','vinoB']);
const opts={captura:{...keySpec,description:'Identificador de ensayo. Por defecto inicial. ultima recupera la última captura registrada.'},
  avanceMin:{...num(0,1440),description:'Minutos simulados desde las 09:00 de Madrid.'}};
const annotations={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
export const supplyTools=[
  {name:'registrar_lectura',title:'Guardar lecturas ficticias de vino',
    description:'Solo ante una petición de registro de datos ficticios. Guarda un lote privado de 1 a 8 lecturas a las 09:00 del ensayo. Cada captura requiere nombre nuevo y vinoB. Omitir consumoB significa desconocido. Las tasas se expresan por hora, edadMin indica antigüedad por dato y extra requiere venceExtraMin. Los valores omitidos de la ruta son supuestos de ensayo. Una repetición exacta devuelve el recibo original. Sin reservas ni juego real.',
    inputSchema:object({lote:{type:'array',minItems:1,maxItems:8,items:item}},['lote']),
    annotations:{...annotations,readOnlyHint:false}},
  {name:'consultar_cobertura',title:'Consultar la autonomía de vino de B',
    description:'¿Hasta cuándo tiene vino B? Usa la captura de ensayo indicada o inicial. Distingue lo observado de la previsión. Explica las dudas, usa la hora de Madrid y enlaza el detalle. No necesita ruta.',
    inputSchema:object(opts),annotations},
  {name:'comparar_envios',title:'Comparar salidas y plazos de suministro',
    description:'Compara cargas desde el instante de evaluación, desde la llegada y con salida aplazada. Por defecto, ensayo inicial de 8 horas, viaje de 120 min y espera de 180 min. anterior identifica una captura para contrastar cambios. Indica límites, horas de Madrid y enlace. Una espera solo es una hipótesis. No programa, reserva ni ejecuta envíos.',
    inputSchema:object({...opts,anterior:keySpec,horas:num(1,168),viajeMin:num(1,1440),esperaMin:num(0,1440)}),annotations}
];
export const supplyErrors={
  entrada_invalida:'Revisa los nombres de los campos, los valores y las unidades del ensayo.',
  deposito_incoherente:'El saldo no puede superar la capacidad de B.',
  captura_no_disponible:'Captura no disponible.',
  captura_no_verificada:'No se pudo verificar la captura. No se muestran saldos.',
  colision_de_captura:'Ese identificador ya tiene otros datos. No se ha registrado ninguna lectura del lote.',
  acceso_denegado:'Operación no disponible.'
};
export async function supplyService(db,name,args,canWrite=false) {
  const spec=supplyTools.find(s=>s.name===name);
  supplyCheck(spec);
  shape(args,Object.keys(spec.inputSchema.properties));
  const store=supplyStore(db);
  if(name==='registrar_lectura'){
    supplyCheck(canWrite===true,'acceso_denegado');
    return {ensayo:true,recibos:await store.record(args.lote)};
  }
  const {captura='inicial',anterior,...params}=args;
  const [receipt,old]=await store.read(captura,...(anterior!==undefined?[anterior]:[]));
  const data=name==='comparar_envios'?await compareSupply(receipt,params,old):
    wineOutlook(receipt,args.avanceMin);
  // Incluso si se pidió "ultima" el enlace conserva la identidad que se resolvió.
  const link=new URLSearchParams({captura:receipt.captura,...params});
  if(old)link.set('anterior',old.captura);
  if(name==='consultar_cobertura')link.set('vista','cobertura');
  const c=data.cobertura??data;
  const madrid={evaluada:madridStamp(c.evaluada),agotamiento:c.agotamiento?madridStamp(c.agotamiento):null,
    renovar:c.revisarAntesDe?madridStamp(c.revisarAntesDe):null};
  if(data.alternativas)madrid.alternativas=data.alternativas.map(a=>({
    opcion:a.opcion,salida:madridStamp(a.salida),llegada:madridStamp(a.llegada),hasta:madridStamp(a.hasta)
  }));
  return {ensayo:true,zona:'Europe/Madrid',madrid,...data,rutaDetalle:'/vino?'+link.toString()};
}
