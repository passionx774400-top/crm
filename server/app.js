'use strict';

require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const apiRoutes = require('./routes');

const app = express();

app.use(helmet({
  contentSecurityPolicy: false
}));
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Mount API routes on /api (works both locally and on Vercel via rewrite /api/(.*) -> /api/index.js)
app.use('/api', apiRoutes);

// Static frontend serving (used in local Node / Render / VPS; Vercel serves public/ from CDN)
const publicDir = path.resolve(__dirname, '../public');
app.use(express.static(publicDir, {
  setHeaders(res, filePath) {
    if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

// Clean JSON 404 for unknown API paths; SPA fallback for non-API routes
app.use((req, res) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ error: `API endpoint not found: ${req.method} ${req.path}` });
  }
  res.sendFile(path.join(publicDir, 'index.html'));
});

module.exports = app;
