import http from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { networkInterfaces } from 'node:os';
import { attachRooms } from './rooms';

const port = Number(process.env.HAWKLINE_SERVER_PORT || process.env.PORT || 8787);
const host = process.env.HAWKLINE_HOST || '0.0.0.0';
const directory = resolve('dist');
const files = new Map<string, Buffer>();
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.woff': 'font/woff', '.png': 'image/png'
};

// Register only files in the built game. The source project and environment files
// are never served. The static build also runs independently on a plain web host.
function registerFiles(folder: string, urlPrefix: string): void {
  for (const entry of readdirSync(folder, {withFileTypes: true})) {
    const name = join(folder, entry.name);
    const url = urlPrefix + '/' + entry.name;
    if (entry.isDirectory()) registerFiles(name, url);
    else if (entry.isFile() && types[extname(name)]) files.set(url, readFileSync(name));
  }
}
if (existsSync(directory)) registerFiles(directory, '');
const index = files.get('/index.html');
if (index) files.set('/index.html', Buffer.from(index.toString('utf8').replace('</head>', '<meta name="hawkline-rooms" content="/rooms"></head>')));
const server = http.createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ ok: true }));
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, {Allow: 'GET, HEAD'}).end();
    return;
  }
  const pathname = request.url?.split('?')[0];
  const name = pathname === '/' ? '/index.html' : pathname || '';
  const file = files.get(name);
  if (!file) { response.writeHead(404).end('Hawkline room server'); return; }
  response.writeHead(200, {
    'Content-Type': types[extname(name)], 'Content-Length': file.length,
    'Cache-Control': name.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
  });
  response.end(request.method === 'HEAD' ? undefined : file);
});
attachRooms(server, true);
server.listen(port, host, () => {
  const address = server.address();
  if (!address || typeof address === 'string') return;
  console.log(`Hawkline on this computer: http://localhost:${address.port}/`);
  if (host === '0.0.0.0') for (const entries of Object.values(networkInterfaces())) {
    for (const ip of entries || []) {
      if (ip.family === 'IPv4' && !ip.internal) console.log(`Friends on your network: http://${ip.address}:${address.port}/`);
    }
  }
});
