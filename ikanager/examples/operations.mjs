// H2.1 · Ejemplo sin conexión. Horas, cantidades y pruebas ficticias.
import {operationBook} from '../src/operations.mjs';

const account={worldId:'demo',accountId:'test'};
const time=mm=>'2026-02-02T08:'+mm+':00Z';
const operationId='op-A',attemptId='intento-A';
const route={originId:'A',destinationId:'B'};
const proposal={kind:'propose',operationId,eventId:'e1',recordedAt:time('00'),
  turnId:'turno-1',proposalId:'p1',stateVersion:'estado-7',rulesVersion:'reglas-1',
  expiresAt:time('05'),intent:{...route,ships:1,
    lines:[{needId:'obra-3',resource:'wood',offset:0,units:320,total:320}]}};
const book=operationBook(account);
book.record(proposal);
book.record({kind:'reserve',operationId,eventId:'e2',recordedAt:time('01'),
  proposalId:'p1',reservationId:'r1'});
const attempt={kind:'attempt',operationId,eventId:'e3',recordedAt:time('02'),
  reservationId:'r1',attemptId};
book.record(attempt);

// La conexión se interrumpe aquí. El proceso siguiente conserva el intento.
const saved=JSON.stringify(book.snapshot());
const recovered=operationBook(account,JSON.parse(saved));
const replay=recovered.record(attempt);
function show(label,mm) {
  const {operations:[op],attempts,deliveries}=recovered.review(time(mm));
  const {operationId,attemptId,status,blockDuplicate,protectCargo,protectShips}=op;
  console.log(JSON.stringify({label,operationId,attemptId,status,attempts,deliveries,
    blockDuplicate,protectCargo,protectShips}));
}
console.log(JSON.stringify(replay));
show('Después de reiniciar y vencer el plan','10');

// Continuación hipotética. Un enlace revisado identifica el movimiento.
// Sin una prueba física, el enlace por sí solo no cambia el resultado.
const movementId='m1',shipment={...route,movementId,cargo:{wood:320}};
const proof=(mm,fact)=>recovered.record({kind:'evidence',eventId:'e'+mm,recordedAt:time(mm),
  fact:{observedAt:time(mm),evidenceId:'f'+mm,...fact}});
proof('11',{kind:'link',source:'review',caseId:attemptId,movementId,basis:'Cotejo ficticio del identificador'});
proof('12',{kind:'departure',source:'fleet',...shipment});
show('Salida acreditada','12');
proof('18',{kind:'receipt',source:'cities',...shipment});
show('Entrega acreditada','18');
