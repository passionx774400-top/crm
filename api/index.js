'use strict';

// Vercel Serverless Function entry point for all /api/* requests.
// Express app is exported directly (no app.listen() on Vercel).
const app = require('../server/app');

module.exports = app;
