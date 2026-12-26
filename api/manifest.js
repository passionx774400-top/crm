// Web App Manifest built from the CRM settings, so the installed app uses the current name and icon.
// Icon URLs carry ?v=<icon_version>; every logo/icon change bumps the version (versioned update strategy).
const { env, publicRest } = require('./_supa');

module.exports = async (req, res) => {
  let name = 'MA Social CRM', v = 1;
  if (env().ok) {
    const r = await publicRest('GET', '/crm_settings?id=eq.1&select=crm_name,icon_version');
    if (r.ok && r.data[0]) { name = r.data[0].crm_name || name; v = r.data[0].icon_version || 1; }
  }
  const icon = (size, purpose) => ({ src: `/api/icon?size=${size}&v=${v}`, sizes: `${size}x${size}`, type: 'image/png', purpose });
  const manifest = {
    id: '/',
    name,
    short_name: name.length > 12 ? name.slice(0, 12) : name,
    description: 'Social media management CRM',
    start_url: '/?source=pwa',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#2346d8',
    icons: [icon(192, 'any'), icon(512, 'any'), icon(512, 'maskable')],
  };
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.end(JSON.stringify(manifest));
};
