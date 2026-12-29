// Dos necesidades distintas compiten en el mismo instante. Datos ficticios.
import {reservationBook} from '../src/reservations.mjs';
import {fleetTimeline} from '../src/merchant-fleet.mjs';

const account={worldId:'demo',accountId:'user'};
const start='2026-03-01T08:00:00Z',end='2026-03-01T08:05:00Z';
const fleet={observedAt:start,purchasedShips:1,bonusShips:1,bonusUntil:end,busyShips:0,upgradeLevel:2};
const balances=['A','B'].map(cityId=>({cityId,resource:'wood',observedAt:start,
  stock:cityId==='A'?400:0,capacity:800}));
const route={originId:'A',destinationId:'B'};
const proposals=[['civil',300,'construction',80],['defense',250,'military',40]];

for(const mode of ['peace','war']) {
  const b=reservationBook(account,{...account,version:7,rulesVersion:'r1',mode,recordedAt:start,
    maxAgeSeconds:900,balances,fleet});
  const requests=proposals.map(([id,n,kind,basePriority])=>{
    const ref={operationId:id,proposalId:'p-'+id,recordedAt:start};
    b.record({...ref,kind:'propose',eventId:'plan-'+id,rulesVersion:'r1',stateVersion:'7',
      expiresAt:end,ranks:[{kind,basePriority}],intent:{...route,ships:1,
        lines:[{needId:id,resource:'wood',units:n,total:n,offset:0}]}});
    return {...ref,...route,eventId:'hold-'+id,reservationId:'r-'+id};
  });
  const result=b.reserveBatch(requests);
  const replay=b.reserveBatch(requests.filter((_,i)=>result[i].accepted));
  const view=b.review(start);
  console.log(JSON.stringify({mode,result,replay,available:view.balances[0].available,
    freeShips:view.fleet.availableShips,version:view.version}));
}

const scenario=fleetTimeline({...fleet,changes:[
  {at:'2026-03-01T08:07:00Z',purchasedShips:2,upgradeLevel:3}]},start);
for(const seconds of [0,300,420]) {
  const {availableShips,perShip,capacity}=scenario.at(seconds);
  console.log(JSON.stringify({seconds,availableShips,perShip,capacity}));
}
