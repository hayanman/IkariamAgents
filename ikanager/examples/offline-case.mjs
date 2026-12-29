// Datos exclusivamente sintéticos. El ejemplo y las pruebas usan la misma interfaz.
export function scenario({originId='A',destinationId='B',stock=900,initial=160,
  capacity=1100,units=330,ships=1,scenarioId='training',turnId='demo'}={}) {
  const scope={worldId:'sandbox',accountId:'demo',scenarioId};
  const rules={version:'rules-v1',maxAgeSeconds:1800,mode:'peace'};
  const at=s=>new Date(Date.parse('2026-03-01T08:00:00Z')+s*1000).toISOString().replace('.000Z','Z');
  const city=(id,n)=>({id,stocks:{wine:n},capacity:{wine:capacity},production_per_hour:{wine:0},
    wine_consumption_per_hour:0,field_times:{'stocks.wine':at(0),'capacity.wine':at(0),
      'production_per_hour.wine':at(0),wine_consumption_per_hour:at(0)}});
  const page={...scope,source:'fixture',captureId:'first',recordedAt:at(0),
    fleet:{observedAt:at(0),purchasedShips:ships,bonusShips:0,busyShips:0,upgradeLevel:0},
    cities:[city(originId,stock),city(destinationId,initial)]};
  const route={originId,destinationId};
  const ids={operationId:'op-1',proposalId:'plan-1'};
  const intent={...route,ships,lines:[{resource:'wine',needId:'need-1',offset:0,units,total:units}]};
  const plan={...ids,kind:'propose',turnId,eventId:'p1',recordedAt:at(1),expiresAt:at(60),
    rulesVersion:rules.version,stateVersion:'1',intent,ranks:[{kind:'tavern',basePriority:90}]};
  const reservation={...route,...ids,eventId:'r1',reservationId:'hold-1',recordedAt:at(2)};
  const request={worldId:scope.worldId,accountId:scope.accountId,...ids,intent,turnId,
    expectedVersion:2,rulesVersion:rules.version,eventId:'a1',reservationId:'hold-1',attemptId:'try-1'};
  const simulation={intent,knownAt:at(1),departAt:at(3),arriveAt:at(123)};
  return {scope,rules,page,at,plan,reservation,request,simulation};
}
