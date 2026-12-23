'use strict';

require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const apiRoutes = require('./routes');
const { startScheduler } = require('./scheduler');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(helmet({
  contentSecurityPolicy: false // Allow Google Fonts, Chart.js CDN, and inline styles matching source app
}));
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// API endpoints
app.use('/api', apiRoutes);

// Static frontend
const publicDir = path.resolve(__dirname, '../public');
app.use(express.static(publicDir, {
  setHeaders(res, filePath) {
    if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

// SPA fallback
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API endpoint not found.' });
  }
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Personal AI CRM running on http://localhost:${PORT}`);
  startScheduler();
});
