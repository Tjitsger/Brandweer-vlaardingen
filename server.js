// Lokaal draaien: webserver met live-updates (Server-Sent Events).
//   node server.js          -> live P2000-feed
//   node server.js --demo   -> nep-meldingen om de kaart te testen
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const core = require('./lib/core');
const DEMO = process.argv.includes('--demo');
const PORT = Number(process.env.PORT) || 3000;

const clients = new Set();
core.onEvent((type, data) => { const s = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(s); });

// ---------- webserver ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/stream') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`event: init\ndata: ${JSON.stringify({ meldingen, kazerne: CONFIG.kazerne, centrum: CONFIG.centrum, status, demo: DEMO, now: Date.now() })}\n\n`);
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clients.delete(res); clearInterval(ping); });
    return;
  }
  if (url.pathname === '/api/meldingen') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(core.snapshot()));
  }
  const file = path.join(__dirname, 'public', url.pathname === '/' ? 'index.html' : path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Niet gevonden'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}).listen(PORT, () => {
  console.log(`Brandweer Vlaardingen live: http://localhost:${PORT}${DEMO ? '  (DEMO-modus)' : ''}`);
  if (DEMO) { core.demoMelding(); setInterval(core.demoMelding, 45000); }
  else { core.poll(); setInterval(core.poll, core.CONFIG.pollSeconds * 1000); }
});
