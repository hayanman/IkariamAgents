// Tres ciudades ficticias y un mercante. La obra se alimenta del panel visible.
import {resources} from '../src/catalog.mjs';
import {constructionJobs,constructionReport} from '../src/construction.mjs';
import {tradeBalance} from '../src/trade-balance.mjs';
import {multiTripPlan} from '../src/multi-trip.mjs';

const account={worldId:'test',accountId:'user'};
const profile={account,ageLimitSeconds:86400,cityIds:['1','2','3'],cityNames:{1:'A',2:'B',3:'C'}};
const knownAt='2026-02-02T08:00:00Z',building='Residencia del Gobernador';
const quote={account,cityId:'2',city:'[1:2] B',observedAt:knownAt,clock:'02.02.2026 9:00:00 CET',
  settled:true,status:'offered',building,text:'Ampliar Nivel 8 Demoler Necesario para el nivel 9: '+
    'Madera: 250 Vino: 30 Mármol: 100 Cristal: 25 Azufre: 50 Tiempo de construcción: 2D 10h'};
const upgrades=constructionJobs(profile,knownAt,[
  {id:'residencia',cityId:'2',building,target:9,dueMinutes:60,quote}
]);
function city(cityId,specialty,wood,rate) {
  const inventory=Object.fromEntries(resources.map(k=>[k,{stock:k==='wood'?wood:200,capacity:5000,
    perHour:k==='wood'?rate:0}]));
  return {cityId,islandId:cityId,specialty,tavern:{actual:10},inventory};
}
const cities=[city('1','wine',200,500),city('2','marble',0,0),city('3','sulfur',0,0)];
const jobs=[...upgrades,{id:'tropa',cityId:'3',kind:'military',dueMinutes:60,costs:{wood:100}}];
const balance=tradeBalance({cities,jobs,horizonMinutes:60});
const fleet={availableShips:1,perShip:100};
const lanes=['2','3'].map(to=>({from:'1',to,open:true,outboundSeconds:120}));
const ports={'1':{loadPerMinute:100},'2':{unloadPerMinute:0},'3':{unloadPerMinute:0}};
for(const modeChanges of [[],[{atSeconds:120,mode:'war'}]]) {
  const plan=multiTripPlan(balance,{knownAt,fleet,lanes,ports,modeChanges});
  const [project]=constructionReport(upgrades,balance,plan,fleet);
  const trips=plan.voyages.map(v=>({to:v.to,load:v.load,mode:v.mode,priority:v.lines[0].priority,
    start:v.timestamps.start,delivered:v.timestamps.delivered,released:v.timestamps.released}));
  console.log(JSON.stringify({modeChanges,trips,readyAt:project.readyAt,remaining:plan.remaining},null,2));
}
