// Génère apercu-serveur.html : la liste des salons et rôles telle qu'elle apparaîtra,
// avec un sélecteur « voir en tant que » pour vérifier les permissions. Hors ligne : npm run apercu
const fs = require('node:fs');
const path = require('node:path');
const util = require('./lib/util');

const struct = util.structure;
const presets = struct.presets || {};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const rulesOf = (item, fallback) => item.overwrites || (item.permissions ? presets[item.permissions] : fallback) || [];

/** Calcule si un ensemble de rôles voit le salon (logique Discord simplifiée : everyone puis rôles, deny < allow). */
function visible(rules, roleKeys) {
  const admin = roleKeys.some((k) => (struct.roles.find((r) => r.key === k)?.permissions || []).includes('Administrator'));
  if (admin) return true;
  let view = true;
  const ev = rules.find((r) => r.role === '@everyone');
  if (ev?.deny?.includes('ViewChannel')) view = false;
  if (ev?.allow?.includes('ViewChannel')) view = true;
  const mine = rules.filter((r) => roleKeys.includes(r.role));
  if (mine.some((r) => r.deny?.includes('ViewChannel'))) view = false;
  if (mine.some((r) => r.allow?.includes('ViewChannel'))) view = true;
  return view;
}

const personas = [
  { id: 'nouveau', label: 'Nouvel arrivant', roles: [] },
  { id: 'citoyen', label: '🌸 Citoyen (règlement accepté)', roles: ['membre'] },
  { id: 'wl', label: '✅ Whitelisté', roles: ['membre', 'whitelist'] },
  { id: 'support', label: '🎧 Support', roles: ['membre', 'whitelist', 'support', 'staff'] },
  { id: 'modo', label: '⚔️ Modérateur', roles: ['membre', 'whitelist', 'moderateur', 'staff'] },
  { id: 'fondateur', label: '👑 Fondateur', roles: ['fondateur'] },
];

let channelsHtml = '';
for (const cat of struct.categories) {
  const catRules = rulesOf(cat, []);
  const catVis = personas.filter((p) => visible(catRules, p.roles)).map((p) => p.id);
  if (cat.name) channelsHtml += `<div class="cat" data-vis="${catVis.join(' ')}" data-children>⌄ ${esc(cat.name)}</div>`;
  for (const ch of cat.channels || []) {
    const vis = personas.filter((p) => visible(rulesOf(ch, catRules), p.roles)).map((p) => p.id);
    const icon = { voice: '🔊', stage: '🎙️', announcement: '📣', forum: '💬' }[ch.type] || '#';
    channelsHtml += `<div class="ch" data-vis="${vis.join(' ')}" title="${esc(ch.topic || '')}"><span class="i">${icon}</span>${esc(ch.name)}<span class="key">${esc(ch.key)}</span></div>`;
  }
}

const rolesHtml = struct.roles.map((r) => `<div class="role"><span class="dot" style="background:${esc(r.color || '#99aab5')}"></span><span style="color:${esc(r.color || '#dbdee1')}">${esc(r.name)}</span>${r.hoist ? '<span class="tag">séparé</span>' : ''}<span class="perms">${esc((r.permissions || []).join(', ') || '—')}</span></div>`).join('');

const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Aperçu — ${esc(util.config.serverName)}</title><style>
*{box-sizing:border-box}body{margin:0;background:#1e1f22;color:#dbdee1;font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif}
header{padding:16px 24px;background:#111214;border-bottom:1px solid #2b2d31}h1{margin:0;font-size:18px;color:#fff}header p{margin:4px 0 0;color:#949ba4}
.wrap{display:flex;gap:24px;padding:24px;flex-wrap:wrap}.side{width:300px;background:#2b2d31;border-radius:8px;padding:12px 8px}
.side h2,.roles h2{font-size:12px;text-transform:uppercase;color:#949ba4;margin:4px 8px 12px;letter-spacing:.04em}
.cat{margin:16px 4px 4px;font-size:12px;font-weight:700;text-transform:uppercase;color:#949ba4;letter-spacing:.02em}
.ch{display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:4px;color:#949ba4;cursor:default}.ch:hover{background:#35373c;color:#dbdee1}
.i{width:18px;text-align:center;opacity:.8}.key{margin-left:auto;font-size:10px;color:#5c5f66;font-family:ui-monospace,monospace}
.hidden{display:none}.roles{flex:1;min-width:320px;background:#2b2d31;border-radius:8px;padding:12px}
.role{display:flex;align-items:center;gap:8px;padding:6px 8px;border-bottom:1px solid #313338}.dot{width:12px;height:12px;border-radius:50%;flex:none}
.tag{font-size:10px;background:#404249;padding:1px 6px;border-radius:8px;color:#b5bac1}.perms{margin-left:auto;font-size:11px;color:#80848e;text-align:right;max-width:55%}
label{display:block;margin:0 8px 8px;color:#b5bac1;font-size:12px}select{width:calc(100% - 16px);margin:0 8px;background:#1e1f22;color:#dbdee1;border:1px solid #3f4147;border-radius:4px;padding:6px}
</style></head><body>
<header><h1>Aperçu de la structure — ${esc(util.config.serverName)}</h1><p>Généré depuis config/structure.json · ${struct.roles.length} rôles · ${struct.categories.reduce((n, c) => n + (c.channels || []).length, 0)} salons</p></header>
<div class="wrap"><div class="side"><h2>Salons</h2>
<label for="as">Voir le serveur en tant que :</label><select id="as">${personas.map((p) => `<option value="${p.id}"${p.id === 'fondateur' ? ' selected' : ''}>${esc(p.label)}</option>`).join('')}</select>
${channelsHtml}</div>
<div class="roles"><h2>Rôles (du plus haut au plus bas)</h2>${rolesHtml}</div></div>
<script>
const sel=document.getElementById('as');
function apply(){const p=sel.value;document.querySelectorAll('[data-vis]').forEach(e=>e.classList.toggle('hidden',!e.dataset.vis.split(' ').includes(p)));
document.querySelectorAll('.cat').forEach(c=>{let n=c.nextElementSibling,any=false;while(n&&!n.classList.contains('cat')){if(!n.classList.contains('hidden'))any=true;n=n.nextElementSibling}if(!any)c.classList.add('hidden')})}
sel.addEventListener('change',apply);apply();
</script></body></html>`;

const out = path.join(__dirname, '..', 'apercu-serveur.html');
fs.writeFileSync(out, html);
console.log(`✅ Aperçu généré : ${out}`);
