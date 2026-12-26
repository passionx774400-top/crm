'use strict';

const app = require('./app');
const { startScheduler } = require('./scheduler');

const PORT = Number(process.env.PORT) || 3000;

app.listen(PORT, () => {
  console.log(`Personal AI CRM running on http://localhost:${PORT}`);
  startScheduler();
});
