import http from 'node:http';
import { attachRooms } from './rooms';

const port = Number(process.env.HAWKLINE_SERVER_PORT || 8787);
const server = http.createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ ok: true }));
  } else {
    response.writeHead(404);
    response.end('Hawkline room server');
  }
});
attachRooms(server, true);
server.listen(port, () => console.log(`Hawkline rooms listening on ws://localhost:${port}/rooms`));
