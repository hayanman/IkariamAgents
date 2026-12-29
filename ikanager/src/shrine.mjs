// H1.5.9.1. La adoración se comparte en la cuenta. El porcentaje de
// producción se observa por separado en cada explotación.
import {clockUTC} from './visible-material.mjs';
import {utc} from './wine.mjs';

export const gods=Object.freeze({wood:'Pan',wine:'Dioniso',marble:'Tique',crystal:'Tea',sulfur:'Hefesto'});
const HOUR=3600000,DAY=24*HOUR;
const check=(ok,msg)=>{if(!ok)throw new TypeError(msg);};
const time=t=>Date.parse(utc(t));
const stamp=n=>utc(new Date(n).toISOString().replace('.000Z','Z'));

// El panel puede ocultar los minutos. Tomamos una unidad de margen por
// ambos lados y nunca convertimos el texto abreviado en una hora exacta.
function duration(text) {
  const m=/^(?:(\d+)D\s*)?(?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:(\d+)s)?$/.exec(text);
  check(m&&m[0]&&typeof text==='string','Contador desconocido');
  const [d,h,min,s]=m.slice(1).map(x=>Number(x??0));
  const seconds=((d*24+h)*60+min)*60+s;
  check(Number.isSafeInteger(seconds)&&seconds>=0&&(!d||h<24)&&min<60&&s<60,'Duración inválida');
  const unit=m[4]?1:m[3]?60:m[2]?3600:86400;
  return {low:Math.max(0,seconds-unit)*1000,high:(seconds+unit)*1000};
}

// Para una donación sin otra extensión, registrar el intervalo en el que
// ocurrió. Una lectura posterior por sí sola no vuelve a iniciar las 72 h.
export function graceWindow({observedAt,worship,timer,donation}) {
  const seen=time(observedAt);
  check(Number.isInteger(worship)&&worship>=0&&worship<=1000,'Adoración fuera de rango');
  let low=null,high=null;
  if(timer!=null&&timer!=='-') {
    const range=duration(timer);
    low=seen+range.low;high=seen+range.high;
  }
  if(donation!=null) {
    const a=time(donation.from),b=time(donation.through);
    check(a<=b&&b<=seen,'Intervalo de donación inválido');
    low=Math.max(low??-Infinity,a+3*DAY);
    high=Math.min(high??Infinity,b+3*DAY);
    check(low<=high,'Donación y contador incompatibles');
  }
  check(worship>0||low==null,'Sin adoración y con contador activo');
  if(low==null)return null;
  return {earliest:stamp(low),latest:stamp(high)};
}

// Escenarios explícitos, sin convertir una conjetura de descenso en datos.
export function worshipAt(reading,targetAt) {
  const {worship,observedAt}=reading;
  const now=time(targetAt);
  check(now>=time(observedAt),'Objetivo anterior a la captura');
  const grace=graceWindow(reading);
  const base={worship,observedAt,grace};
  if(targetAt===observedAt)return {...base,status:'observed'};
  if(!worship)return {...base,status:'inactive'};
  if(!grace)return {...base,status:'review',reason:'unknown_timer'};
  if(targetAt<grace.earliest)return {...base,status:'protected'};
  // Dos hipótesis para el primer salto, al acabar el plazo o un día después.
  const remaining=first=>Math.max(0,worship-100*Math.max(0,1+Math.floor((now-first)/DAY)));
  const range=delay=>({min:remaining(time(grace.earliest)+delay),max:remaining(time(grace.latest)+delay)});
  return {...base,status:'review',reason:'check_worship',
    hypothesis:{step:100,hours:24,atExpiry:range(0),afterDay:range(DAY)}};
}

// El texto comprende desde «Favor» hasta el último contador. Pluto no
// aporta un recurso de los cinco que gestiona el motor de existencias.
export function parseShrine({clock,cityId,level,text,donations={}}) {
  const observedAt=clockUTC(clock);
  const rows=text.replace(/[\u2066-\u2069]/g,'').split('\n').map(s=>s.trim()).filter(Boolean);
  const pool=/^Favor:\s*([\d\s.]+)$/.exec(rows.shift());
  check(pool&&/^(?:\d+|\d{1,3}(?:[. \u00a0]\d{3})+)$/.test(pool[1]),'Saldo de favor desconocido');
  const favor=Number(pool[1].replace(/[.\s]/g,''));
  if(/^Vista general\s+Venerar$/.test(rows[0]))rows.shift();
  const readings={};
  while(rows.length) {
    const name=rows.shift(),timer=/^Benevolencia:\s*(.+)$/.exec(rows.shift());
    check(timer,'Falta contador del santuario');
    const bar=/^(\d+)\s*\/\s*1000$/.exec(rows[0]);
    if(bar)rows.shift();
    if(name==='Pluto')continue;
    const resource=Object.keys(gods).find(k=>gods[k]===name);
    check(resource&&bar&&!readings[resource],'Dios desconocido, ausente o repetido');
    readings[resource]={worship:Number(bar[1]),timer:timer[1]};
    if(Object.hasOwn(donations,name))readings[resource].donation=donations[name];
  }
  check(Object.keys(donations).every(name=>Object.values(gods).includes(name)),'Donación desconocida');
  const item={observedAt,cityId,level,favor,readings};
  validateShrine(item);
  return item;
}

export function validateShrine(item) {
  const {level,favor,observedAt,readings}=item;
  check(Number.isSafeInteger(level)&&level>0&&Number.isSafeInteger(favor)&&favor>=0,'Santuario inválido');
  check(Object.keys(readings).length===Object.keys(gods).length,'Panel incompleto');
  for(const k of Object.keys(gods)) {
    check(Object.hasOwn(readings,k),'Falta una deidad');
    graceWindow({...readings[k],observedAt});
  }
}
