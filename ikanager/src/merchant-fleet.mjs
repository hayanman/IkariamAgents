// H2.2 · Las cifras de cabecera ya incluyen la bonificación de conexión.
// La ocupación externa se mantiene hasta recibir un nuevo dato.
import {add,check,units} from './trade-balance.mjs';
import {utc} from './wine.mjs';

export const BASE_CAPACITY=500,UPGRADE_STEP=20;
export const shipCapacity=level=>add(BASE_CAPACITY,units(units(level)*UPGRADE_STEP));

// H2.6 · Una cabecera parcial puede volver a importar el mismo total
// sin mencionar cuándo vence el bonus. El instante de registro de ese
// resumen no constituye una renovación. Ambas lecturas ya están validadas.
export function reconcileFleet(previous,incoming,refreshBy) {
  const {purchasedShips,bonusShips,bonusUntil}=previous;
  const {observedAt}=incoming;
  check(observedAt>=previous.observedAt,'La flota retrocede');
  const deadline=bonusUntil??refreshBy;
  if(!deadline||observedAt>=deadline)return {fleet:incoming};
  const header=incoming.purchasedShips===undefined;
  if(!bonusUntil) {
    // Sigue sin saberse qué parte de un total distinto vencerá.
    const resolved=incoming.bonusUntil||incoming.bonusShips===0;
    return resolved?{fleet:incoming}:{fleet:incoming,refreshBy:deadline};
  }
  const matches=header?incoming.total===purchasedShips+bonusShips:
    incoming.purchasedShips===purchasedShips&&incoming.bonusShips===bonusShips;
  if(observedAt===previous.observedAt)
    check(matches&&(!incoming.bonusUntil||incoming.bonusUntil<=bonusUntil),
      'Cambiar la composición o prolongar el bonus exige una lectura posterior');
  if(incoming.bonusUntil||incoming.bonusShips===0)return {fleet:incoming};
  if(header&&matches)return {fleet:{...incoming,purchasedShips,bonusShips,bonusUntil}};
  if(incoming.bonusShips===bonusShips)return {fleet:{...incoming,bonusUntil}};
  // El total nuevo vale hasta el próximo vencimiento conocido. Si falta
  // el desglose, no se puede atribuir la diferencia a compras ni a regalos.
  return {fleet:incoming,refreshBy:deadline};
}

const allowed=['purchasedShips','bonusShips','bonusUntil','total','free','busyShips','upgradeLevel','perShip'];
function only(o,names) {
  check(o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).every(k=>names.includes(k)),
    'Campo desconocido en la flota mercante');
}

function update(prev,patch,at) {
  const {purchasedShips,bonusShips,bonusUntil,total,free,busyShips,perShip,upgradeLevel}=patch;
  const next={...prev};
  if(upgradeLevel!==undefined||perShip!==undefined) {
    next.upgradeLevel=upgradeLevel===undefined?units((units(perShip)-BASE_CAPACITY)/UPGRADE_STEP):upgradeLevel;
    next.perShip=shipCapacity(next.upgradeLevel);
    check(perShip===undefined||perShip===next.perShip,'La capacidad contradice el nivel de mejora');
  }
  check(next.perShip,'Falta la capacidad o el nivel de mejora');
  if(purchasedShips!==undefined||bonusShips!==undefined) {
    next.purchasedShips=units(purchasedShips===undefined?prev.purchasedShips:purchasedShips);
    next.bonusShips=units(bonusShips===undefined?prev.bonusShips:bonusShips);
    next.total=add(next.purchasedShips,next.bonusShips);
    check(total===undefined||units(total)===next.total,'La cabecera contradice el desglose de mercantes');
    if(bonusShips!==undefined)next.bonusUntil=null;
  } else if(total!==undefined) {
    // Una nueva cabecera sin desglose sustituye cualquier desglose anterior.
    next.total=units(total);
    next.purchasedShips=next.bonusShips=next.bonusUntil=null;
  }
  units(next.total);
  if(bonusUntil!==undefined) {
    check(next.bonusShips>0&&utc(bonusUntil)>at,'Vencimiento de bonificación inválido');
    next.bonusUntil=bonusUntil;
  }
  if(free!==undefined) {
    next.busyShips=units(next.total-units(free));
    check(busyShips===undefined||next.busyShips===units(busyShips),'Ocupación contradictoria');
  } else if(busyShips!==undefined) {
    check(units(busyShips)<=next.total,'Más barcos ocupados que mercantes');
    next.busyShips=busyShips;
  }
  // Que se reduzca el total no demuestra que vuelva un barco ocupado.
  next.availableShips=Math.max(0,next.total-units(next.busyShips));
  next.capacity=units(next.availableShips*next.perShip);
  return next;
}

// Solo las simulaciones admiten cambios futuros. Un cambio expresa valores
// absolutos. El mismo bonus leído dos veces nunca se acumula.
export function fleetTimeline(fleet,knownAt) {
  if(fleet?.observedAt===undefined) {
    only(fleet,['availableShips','perShip']);
    const {availableShips,perShip}=fleet;
    check(units(perShip)>0,'Capacidad de barco nula');
    units(units(availableShips)*perShip);
    return {current:{availableShips,perShip},steps:[],at:()=>({availableShips,perShip}),dynamic:false};
  }
  only(fleet,[...allowed,'observedAt','changes']);
  const {observedAt,changes=[]}=fleet;
  check(utc(observedAt)<=utc(knownAt)&&Array.isArray(changes),'Lectura futura o cambios incorrectos');
  const steps=[];
  let state=update({},fleet,observedAt);
  const save=at=>{
    const atSeconds=(Date.parse(at)-Date.parse(knownAt))/1000;
    steps.push({atSeconds,...state});
  };
  const expire=()=>{
    const at=state.bonusUntil;
    state=update(state,{bonusShips:0},at);
    return at;
  };
  if(state.bonusUntil&&state.bonusUntil<=knownAt)expire();
  const current=state;
  let previous=knownAt;
  for(const change of changes) {
    only(change,[...allowed,'at']);
    const {at}=change;
    check(utc(at)>previous&&Object.keys(change).length>1,'Cambios futuros de flota fuera de orden');
    if(state.bonusUntil&&state.bonusUntil<=at) {
      const end=expire();
      if(end<at)save(end);
    }
    state=update(state,change,at);
    save(at);
    previous=at;
  }
  if(state.bonusUntil)save(expire());
  return {current,steps,dynamic:true,at:seconds=>steps.findLast(s=>s.atSeconds<=seconds)??current};
}

export function fleetReading({at,free,total},upgradeLevel) {
  const fleet={observedAt:utc(at),free,total,upgradeLevel};
  fleetTimeline(fleet,at);
  return fleet;
}
