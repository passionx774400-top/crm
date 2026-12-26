// Serves the app icon saved in CRM settings (a 512x512 PNG made in the browser when the admin saves the logo/icon).
// With ?v=N the response is cached forever; a new version number means a new URL, so browsers fetch the new icon.
const { env, publicRest } = require('./_supa');

const FALLBACK = { 64: '/icons/icon-192.png', 180: '/icons/apple-touch-icon.png', 192: '/icons/icon-192.png', 512: '/icons/icon-512.png' };

module.exports = async (req, res) => {
  const q = new URL(req.url, 'http://x').searchParams;
  const size = Number(q.get('size')) || 512;
  const fallback = FALLBACK[size] || '/icons/icon-512.png';
  let png = null;
  if (env().ok) {
    const r = await publicRest('GET', '/crm_settings?id=eq.1&select=icon_png');
    const d = r.ok && r.data[0] && r.data[0].icon_png;
    const m = typeof d === 'string' && d.match(/^data:image\/png;base64,(.+)$/);
    if (m) png = Buffer.from(m[1], 'base64');
  }
  if (!png) {
    res.statusCode = 302;
    res.setHeader('Location', fallback);
    res.setHeader('Cache-Control', 'no-cache');
    return res.end();
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', q.get('v') ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.end(png);
};
