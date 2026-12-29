// Presupuesto y ciudades ficticios. El mismo barco no puede servir a dos destinos.
import {resources} from '../src/catalog.mjs';
import {constructionJobs,constructionReport} from '../src/construction.mjs';
import {tradeBalance} from '../src/trade-balance.mjs';
import {matchTrade} from '../src/trade-plan.mjs';

const account={worldId:'test',accountId:'user'};
const profile={account,ageLimitSeconds:86400,cityIds:['1','2','3'],cityNames:{1:'A',2:'B',3:'C'}};
const knownAt='2026-02-02T08:00:00Z';
const building='Residencia del Gobernador';
const quote={account,cityId:'2',city:'[1:2] B',observedAt:knownAt,clock:'02.02.2026 9:00:00 CET',
  settled:true,status:'offered',building,text:'Ampliar Nivel 8 Demoler Necesario para el nivel 9: '+
    'Madera: 130 Vino: 30 Mármol: 100 Cristal: 25 Azufre: 50 Tiempo de construcción: 2D 10h'};
const upgrades=constructionJobs(profile,knownAt,[
  {id:'residencia',cityId:'2',building,target:9,dueMinutes:120,quote}
]);
function city(cityId,specialty,stocks,woodRate) {
  const inventory=Object.fromEntries(resources.map(k=>[k,{stock:stocks[k]??0,capacity:5000,
    perHour:k==='wood'?woodRate:k===specialty?10:0}]));
  return {cityId,islandId:cityId,specialty,tavern:{actual:10},inventory};
}
const cities=[
  city('1','wine',{wood:100,wine:300},20),
  city('2','marble',{wood:10,wine:50,marble:80,crystal:25,sulfur:50},10),
  city('3','sulfur',{wine:50},0)
];
const jobs=[...upgrades,{id:'tropa',cityId:'3',kind:'military',dueMinutes:120,costs:{wood:100}}];
const fleet={availableShips:1,perShip:100};
const lanes=['2','3'].map(to=>({from:'1',to,minutes:45,open:true}));
for(const mode of ['peace','war']) {
  const balance=tradeBalance({cities,jobs,mode,horizonMinutes:120,bufferMinutes:0});
  const plan=matchTrade(balance,{fleet,lanes});
  const [project]=constructionReport(upgrades,balance,plan,fleet);
  console.log(JSON.stringify({mode,requests:plan.requests,project},null,2));
}
