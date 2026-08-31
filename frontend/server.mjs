import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const publicDir = fileURLToPath(new URL('./public/', import.meta.url));
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const apiBase = process.env.API_BASE || 'http://127.0.0.1:8000';
const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

createServer((request, response) => {
  const requestUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
  if (requestUrl.pathname === '/config.js') {
    response.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    response.end(`window.__APP_CONFIG__ = ${JSON.stringify({API_BASE: apiBase})};`);
    return;
  }
  const relativePath = decodeURIComponent(requestUrl.pathname === '/' ? 'index.html' : requestUrl.pathname.slice(1));
  const requestedFile = resolve(publicDir, relativePath);
  const safeFile = requestedFile.startsWith(publicDir) && existsSync(requestedFile) && statSync(requestedFile).isFile()
    ? requestedFile
    : resolve(publicDir, 'index.html');

  if (!requestedFile.startsWith(publicDir)) {
    response.writeHead(403, {'Content-Type': 'text/plain; charset=utf-8'});
    response.end('Forbidden');
    return;
  }

  response.writeHead(200, {
    'Content-Type': contentTypes[extname(safeFile)] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  createReadStream(safeFile).pipe(response);
}).listen(port, host, () => {
  console.log(`MaintPilot 用户前端：http://${host}:${port}`);
});
