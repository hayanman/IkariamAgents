// Datos ficticios. El mismo barco puede cargar dos materiales del mismo trayecto.
import {tradeBalance} from '../src/trade-balance.mjs';
import {matchTrade,dailyWinePlan} from '../src/trade-plan.mjs';
import {resources} from '../src/catalog.mjs';

function city(cityId,islandId,specialty,stocks,output,actual) {
  const inventory=Object.fromEntries(resources.map(r=>[r,{stock:stocks[r]??0,capacity:5000,
    perHour:r===specialty?output:r==='wood'?5:0}]));
  return {cityId,islandId,specialty,inventory,tavern:{actual}};
}
const cities=[
  city('A','norte','wine',{wine:1000,wood:300},100,20),
  city('B','sur','marble',{wine:240,marble:20},10,60),
  city('C','sur','marble',{wine:1200,marble:900},20,10),
  city('D','este','sulfur',{wine:600,sulfur:300,wood:30},10,10)
];
cities[0].inventory.wine.floor=600;
const balance=tradeBalance({cities,horizonMinutes:480,bufferMinutes:0,jobs:[
  {cityId:'B',id:'obra',kind:'construction',dueMinutes:120,costs:{marble:100,wood:70}},
  {cityId:'D',id:'tropa',kind:'military',dueMinutes:180,costs:{wood:95,sulfur:100}}
]});
const plan=matchTrade(balance,{fleet:{perShip:300,availableShips:3},lanes:[
  {from:'A',to:'B',open:true,minutes:120},
  {from:'C',to:'B',open:true,minutes:30},
  {from:'A',to:'D',open:true,minutes:90}
]});
console.log(JSON.stringify({islands:balance.islands,maintenance:dailyWinePlan(balance),plan},null,2));
