// Local development & self-hosting server for MA Social CRM.
// Serves static files (index.html, sw.js, icons/) and dispatches /api/* Vercel functions.
try { require('dotenv').config(); } catch (_) {}

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8',
  '.ico': 'image/x-icon',
};

const API = {
  '/api/config': require('./api/config'),
  '/api/admin': require('./api/admin'),
  '/api/ai': require('./api/ai'),
  '/api/manifest': require('./api/manifest'),
  '/api/icon': require('./api/icon'),
};

function enhanceRes(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(obj));
  };
  return res;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;

  if (p === '/manifest.webmanifest') {
    req.url = '/api/manifest' + url.search;
    return API['/api/manifest'](req, enhanceRes(res));
  }
  if (API[p]) {
    try {
      await API[p](req, enhanceRes(res));
    } catch (e) {
      console.error('[api error]', p, e);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: e.message || 'Internal server error' }));
      }
    }
    return;
  }

  // Static files
  let rel = p === '/' ? '/index.html' : p;
  rel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(ROOT, rel);
  if (!filePath.startsWith(ROOT)) { res.statusCode = 403; return res.end('Forbidden'); }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      // Fallback to index.html for clean URLs
      if (err.code === 'ENOENT' && !path.extname(rel)) {
        return fs.readFile(path.join(ROOT, 'index.html'), (e2, html) => {
          if (e2) { res.statusCode = 404; return res.end('Not found'); }
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.end(html);
        });
      }
      res.statusCode = 404;
      return res.end('Not found');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    if (rel === '/sw.js' || rel === '/index.html') res.setHeader('Cache-Control', 'no-cache');
    res.end(data);
  });
});

server.listen(PORT, () => {
  console.log(`MA Social CRM running at http://localhost:${PORT}`);
  console.log(`Gemini AI: ${process.env.GEMINI_API_KEY ? 'configured' : 'not set (add GEMINI_API_KEY to .env)'}`);
});
