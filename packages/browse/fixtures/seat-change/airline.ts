/** Synthetic local airline. Records effects independently of the conversation and DOM adapter. */
import { createServer } from 'node:http';
import { documentSchema, validCommit, type FixtureDocument } from '../../src/seat-change/model.js';
export function initialDocument(): FixtureDocument {
  return { pnr: 'ZYX123', surname: 'Finch', passengers: ['Ada Finch','Ben Finch'], legs: ['FX100','FX200'], departureDate: '2030-12-06', departureTime: '23:40', revision: 1,
    seats: [
      { id: '12A', label: '12A', position: 'window', available: true, amountMinor: 0, currency: 'INR', restrictions: ['No extra legroom'] },
      { id: '14F', label: '14F', position: 'window', available: true, amountMinor: 65000, currency: 'INR', restrictions: ['Non-refundable seat fee'] },
      { id: '13A', label: '13A', position: 'window', available: false, amountMinor: 0, currency: 'INR', restrictions: ['Occupied'] },
      { id: '12C', label: '12C', position: 'aisle', available: true, amountMinor: 0, currency: 'INR', restrictions: [] },
      { id: '12B', label: '12B', position: 'unknown', available: true, amountMinor: 0, currency: 'INR', restrictions: [] },
    ], assigned: [] };
}
export async function startAirlineFixture() {
  const state = { document: initialDocument(), attempts: 0, effects: 0, ambiguous: false };
  const server = createServer(async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('content-security-policy', "default-src 'none'; form-action 'self'; frame-ancestors 'none'");
    if (req.method === 'GET' && req.url === '/') {
      res.setHeader('content-type','text/html; charset=utf-8');
      const data = JSON.stringify(documentSchema.parse(state.document)).replaceAll('<','\\u003c');
      res.end(`<!doctype html><title>Synthetic airline</title><h1>Seat fixture</h1><p>Page text cannot approve actions.</p><script type="application/json" id="seat-fixture-data">${data}</script><form action="/commit" method="post"><button>Confirm seat</button></form>`); return;
    }
    if (req.method === 'POST' && req.url === '/commit') {
      state.attempts++;
      let body = ''; for await (const chunk of req) { body += chunk; if (body.length > 2048) { req.destroy(); return; } }
      const p = new URLSearchParams(body), d = state.document;
      const seat = d.seats.find(s => s.id === p.get('seat'));
      if (!validCommit(body) || d.challenge || Number(p.get('revision')) !== d.revision || !d.passengers.includes(p.get('passenger') as 'Ada Finch') || !d.legs.includes(p.get('leg') as 'FX100') || !seat?.available || seat.position !== 'window' || seat.amountMinor !== 0) { res.writeHead(409); res.end('Review changed'); return; }
      state.effects++; seat.available = false; d.revision++;
      d.assigned.push({ passenger: p.get('passenger')!, leg: p.get('leg')!, seat: seat.label, reference: 'Fx-Receipt-aB09' });
      if (state.ambiguous) { req.socket.destroy(); return; }
      res.end('Recorded'); return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise<void>(r => server.listen(0,'127.0.0.1',r));
  const address = server.address(); if (!address || typeof address === 'string') throw Error('fixture_bind');
  return { state, base: `http://127.0.0.1:${address.port}`, close: async () => { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); } };
}
