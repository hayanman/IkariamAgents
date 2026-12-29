// H1.5.9. El total que muestra el juego ya incluye sus modificadores.
// Esta segunda vía explica ese total o ensaya un cambio, nunca lo vuelve a multiplicar.
import {resources} from './catalog.mjs';
import {utc} from './wine.mjs';

export const PRODUCTION_MODEL='production.components.v1';
export const factors=Object.freeze(['workers','helpers','technocracy','world','reward','theater',
  'helios','building','deity','corruption']);
const sumKeys=['reward','theater','helios','building','deity'];
const check=(ok,message)=>{if(!ok)throw new TypeError(message);};
const number=(n,k)=>check(Number.isFinite(n)&&n>=0&&n<=Number.MAX_SAFE_INTEGER,'Valor inválido de '+k);

// workers y helpers son las contribuciones que muestra el desglose. La cantidad
// de personas asignadas al edificio no permite reconstruirlas en todos los casos.
export function productionBreakdown(parts) {
  const missing=[];
  for(const k of factors) {
    if(!Object.hasOwn(parts,k)||parts[k]==null)missing.push(k);
    else number(parts[k],k);
  }
  if(missing.length)return {status:'incomplete',missing};
  // El orden de aplicación de la corrupción positiva aún no está contrastado.
  if(parts.corruption!==0)return {status:'unsupported',reason:'corruption'};
  const base=parts.workers+parts.helpers*(1+parts.technocracy/100);
  const local=sumKeys.reduce((n,k)=>n+parts[k],0);
  const raw=base*(1+parts.world/100)*(1+local/100);
  number(raw,'producción');
  return {status:'hypothesis',model:PRODUCTION_MODEL,base,local,
    rawPerHour:raw,estimatedPerHour:Math.round(raw)};
}

// Cada término se expresa en puntos porcentuales salvo workers y helpers.
// Tener varios paquetes en el inventario no añade tantos efectos activos.
export function productionAt({resource,observedAt,productionPerHour,parts,expires={}},targetAt,
    override={}) {
  check(resources.includes(resource)&&utc(targetAt)>=utc(observedAt),'Serie o fecha incorrectas');
  number(productionPerHour,'total observado');
  const current=productionBreakdown(parts),expired=[];
  for(const [k,at] of Object.entries(expires)) {
    check(factors.includes(k)&&utc(at)>observedAt,'Vencimiento inválido');
    if(at<=targetAt)expired.push(k);
  }
  const keys=Object.keys(override);
  for(const k of keys) {
    check(factors.includes(k),'Factor desconocido');
    number(override[k],k);
  }
  const delta=current.status==='hypothesis'?current.rawPerHour-productionPerHour:null;
  const audit={current,delta,expired};
  if(expired.some(k=>!keys.includes(k)))return {...audit,status:'refresh',reason:'expired'};
  if(!keys.length)return {...audit,status:targetAt===observedAt?'observed':'constant',productionPerHour};
  // Solo una hipótesis explícita puede completar un porcentaje en blanco.
  const alternative=productionBreakdown({...parts,...override});
  return {...audit,status:'scenario',alternative};
}

// Reproducir el cambio de tasa con los demás componentes congelados.
// La tasa nueva se usa solo para puntuar la hipótesis, nunca como factor.
export function contrastProduction(before,after,override={}) {
  check(typeof before.cityId==='string'&&before.cityId.length>0&&before.cityId===after.cityId&&
    before.resource===after.resource&&utc(before.observedAt)<utc(after.observedAt),
    'Serie o instantes incompatibles');
  number(after.productionPerHour,'nuevo total');
  const measured=after.parts?.deity;
  if(measured!=null&&Object.hasOwn(override,'deity'))
    check(measured===override.deity,'Bono incompatible con la lectura');
  const changes={...override,...(measured==null?{}:{deity:measured})};
  check(Object.keys(changes).length,'Falta indicar la hipótesis');
  const scenario=productionAt(before,after.observedAt,changes);
  if(scenario.status==='refresh')return scenario;
  const {alternative}=scenario;
  const actual=after.productionPerHour;
  const result={status:alternative.status,from:before.observedAt,through:after.observedAt,
    actual,observedChange:actual-before.productionPerHour,assumptions:{...override},alternative};
  if(alternative.status!=='hypothesis')return result;
  return {...result,roundedError:alternative.estimatedPerHour-actual};
}

const decimal=s=>{
  const clean=s.replace(/[\s\u2066-\u2069]/g,'');
  check(/^\d+(?:,\d+)?$/.test(clean),'Número de producción no reconocido');
  return Number(clean.replace(',','.'));
};

// Solo la ayuda emergente en español del rendimiento, desde Trabajador hasta Total.
// Una celda vacía del mundo no demuestra por sí sola el 0 %.
export function parseProductionTip(text) {
  const fields=new Map([['Trabajador producción','workers'],['Ayudante','helpers'],
    ['Tecnocracia','technocracy'],['Mundo','world'],['Bono recompensa','reward'],
    ['Teatro de Proyección','theater'],['Torre de Helios','helios'],['Corrupción','corruption'],
    ['Total','tooltipTotal']]);
  const parts={},names={};
  let tooltipTotal;
  for(const row of text.replace(/[\u2066-\u2069]/g,'').split('\n')) {
    if(!row.trim())continue;
    const match=/^\s*(?:•\s*)?([^:]+):\s*(.*?)\s*$/.exec(row);
    check(match,'Fila de producción desconocida');
    const [,label,value]=match;
    let k=fields.get(label);
    if(/^Dioses \(.+\)$/.test(label))k='deity';
    if(['Vinicultor','Cantero','Cabaña del Guardabosques','Torre del Alquimista',
      'Soplador de vidrio'].includes(label))k='building';
    check(k&&!Object.hasOwn(parts,k)&&!(k==='tooltipTotal'&&tooltipTotal!=null),
      'Campo desconocido o repetido');
    if(k==='tooltipTotal'){tooltipTotal=decimal(value);continue;}
    if(['building','deity'].includes(k))names[k]=label;
    if(!value)parts[k]=null;
    else if(k==='workers'||k==='helpers')parts[k]=decimal(value);
    else {
      check((k==='corruption'?/^-?\s*[\d\s,]+%$/:/^\+?\s*[\d\s,]+%$/).test(value),'Porcentaje inválido');
      parts[k]=decimal(value.replace(/^[+-]|%$/g,''));
    }
  }
  check(tooltipTotal!=null&&factors.every(k=>Object.hasOwn(parts,k)),'Desglose parcial');
  return {parts,names,tooltipTotal};
}
