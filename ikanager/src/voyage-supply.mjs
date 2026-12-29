// Saldos de la simulación. El libro real nunca recibe estas operaciones.
import {add,series,units} from './trade-balance.mjs';

// Una tasa tiene como máximo seis decimales. No redondear cada tramo
// entre dos eventos o se perderían fracciones de producción.
const scale=3600000000n;
const ticks=n=>BigInt(Math.round(n*1e6));
const min=(a,b)=>a<b?a:b;

export function voyageSupply(balance) {
  const sources=new Map(),destinations=new Map();
  const drink=new Map(balance.coverage.map(c=>[c.cityId,c]));
  const demand=new Set(balance.imports.map(v=>series(v.cityId,v.resource)));
  for(const row of balance.balances) {
    const k=series(row.cityId,row.resource);
    destinations.set(k,{...row,claimed:0,last:0});
    const tavern=row.resource==='wine'?drink.get(row.cityId):null;
    if(!row.producer||!row.production||demand.has(k)||tavern?.review||tavern?.ownRisk)continue;
    // Si hay proyectos o salidas protegidos no se ofrece de nuevo la
    // producción que ya pudo financiar sus pagos. Se conserva el excedente.
    const committed=row.localJobs||row.scheduled;
    const net=ticks(row.production)-ticks(tavern?.demand??0);
    const rate=committed||net<0n?0n:net;
    const protectedUnits=Math.max(row.stock-row.available,add(row.reserve,row.held));
    // Sin tope observado podemos reponer el espacio que acabamos de vaciar,
    // sin superar el saldo de partida ni anticipar una capacidad mayor.
    const cap=(row.capacity??row.stock)-protectedUnits;
    sources.set(k,{cityId:row.cityId,resource:row.resource,rate,cap:BigInt(cap)*scale,
      credit:BigInt(row.stock-protectedUnits)*scale,at:0,valid:row.validMinutes*60,
      opening:row.available,shipped:0,refillOnly:row.capacity==null});
  }
  const credit=(s,t)=>min(s.cap,s.credit+s.rate*BigInt(Math.min(t,s.valid)-s.at));
  function offer(from,resource,t) {
    const source=sources.get(series(from,resource));
    if(!source)return {reason:'no_surplus'};
    if(t>source.valid)return {reason:'refresh_origin'};
    const available=Math.max(0,Number(credit(source,t)/scale));
    return {source,available};
  }
  // Siguiente instante en que hay n unidades completas, sin redondear
  // a minutos ni inventar crecimiento después del vencimiento.
  function readyFor(source,n) {
    const target=BigInt(n)*scale;
    if(!source.rate||target>source.cap)return Infinity;
    const missing=target-source.credit;
    if(missing<=0n)return source.at;
    const at=source.at+Number((missing+source.rate-1n)/source.rate);
    return at>source.valid?Infinity:at;
  }
  // Cota previa al reparto. Se cede a una petición toda la oferta posible
  // de sus orígenes, sin saturación, colas, competencia ni falta de flota.
  function minimumGap(request,routes) {
    let remaining=request.requested;
    const d=destinations.get(series(request.cityId,request.resource));
    for(const lane of routes) {
      if(!lane.open||lane.to!==request.cityId||!lane.limit)continue;
      const s=sources.get(series(lane.from,request.resource));
      if(!s)continue;
      const deadline=Math.min(request.dueMinutes,d.validMinutes)*60;
      const latest=Math.min(s.valid,deadline-lane.outboundSeconds-1-(lane.destination.unloadPerMinute?1:0));
      if(latest<0)continue;
      const upper=(s.credit+s.rate*BigInt(latest))/scale;
      if(upper>0n)remaining-=Number(min(BigInt(remaining),upper));
    }
    return remaining;
  }
  // Las entradas ya propuestas ocupan espacio aunque el viaje esté en marcha.
  // El límite superior no descuenta gastos o consumos aún sin verificar.
  function accepts(to,resource,n,delivered) {
    const d=destinations.get(series(to,resource));
    if(d?.capacity==null)return 'space_unknown';
    if(delivered>d.validMinutes*60)return 'refresh_before_delivery';
    const end=Math.max(d.last,delivered);
    const gain=(ticks(d.production)*BigInt(end)+scale-1n)/scale;
    if(BigInt(d.upper)+gain+BigInt(d.claimed)+BigInt(n)>BigInt(d.capacity))return 'no_space';
    return null;
  }
  function take(from,to,resource,n,start,delivered) {
    const s=sources.get(series(from,resource)),d=destinations.get(series(to,resource));
    s.credit=credit(s,start)-BigInt(n)*scale;
    if(s.credit<0n)throw Error('Saldo de origen insuficiente');
    s.at=start;
    s.shipped=add(s.shipped,n);
    d.claimed=add(d.claimed,n);
    d.last=Math.max(d.last,delivered);
  }
  const audit=()=>[...sources.values()].filter(s=>s.shipped).map(s=>({
    cityId:s.cityId,resource:s.resource,opening:s.opening,shipped:s.shipped,
    replenished:units(Math.max(0,s.shipped-s.opening)),refillOnly:s.refillOnly
  }));
  return {offer,accepts,take,audit,readyFor,minimumGap};
}
