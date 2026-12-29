// Una colonia ficticia solicita una ruta diaria cuando quedan menos de dos horas.
import {assessRoute,watchTavern} from '../src/incidents.mjs';
import {productionAt} from '../src/production.mjs';

const observedAt='2026-03-07T06:10:00Z',knownAt='2026-03-07T06:15:00Z';
const reading={worldId:'demo',accountId:'demo',cityId:'1',resource:'wine',
  units:1200,observedAt,recordedAt:knownAt,readingId:'ejemplo'};
const route={originId:'1',destinationId:'2',slot:'0',hour:9,resource:'wine',units:1700,
  validThrough:'2026-03-09T06:10:00Z'};
const production={resource:'wine',observedAt,productionPerHour:294,
  parts:{workers:100,helpers:10,technocracy:20,world:50,reward:20,
    building:40,deity:15,helios:0,theater:0,corruption:0}};
const common={productionPerHour:294,consumptionPerHour:60,selectedPerHour:60,knownAt};
const result=assessRoute({...common,reading,route,capacity:8000,leadMinutes:20,
  conditions:{perShip:500,availableShips:4,portsClear:true,destinationSpace:2000}});
const stopped=watchTavern({...common,observedAt,units:110,consumptionPerHour:0});
const change=productionAt(production,knownAt,{theater:10});
console.log(JSON.stringify({result,stopped,change},null,2));
