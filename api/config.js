// Public configuration for the browser: the Supabase URL and the publishable (anon) key are safe to expose
// (Row Level Security protects the data). The secret / service role key is NEVER returned.
// adminApi tells the app whether client-login management (/api/admin) is available.
const { env, send } = require('./_supa');

module.exports = (req, res) => {
  const e = env();
  if (e.anonIsSecret) console.error('The public Supabase key variable contains a SECRET key. Use the publishable key instead.');
  if (!e.ok) return send(res, 200, { configured: false });
  send(res, 200, { configured: true, supabaseUrl: e.url, supabaseAnonKey: e.anon, adminApi: e.adminOk });
};
