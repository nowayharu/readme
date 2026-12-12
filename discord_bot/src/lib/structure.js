// Moteur de structure : applique structure.json sur un serveur EXISTANT,
// en réutilisant ce qui existe déjà (par id mémorisé, nom ou alias) au lieu de tout recréer.
// Les messages et l'historique des salons repris sont donc conservés.
//
// Le même code tourne en mode "aperçu" (dryRun) et en mode réel : l'aperçu montre
// exactement ce que l'application fera, pas une estimation.
const fs = require('node:fs');
const path = require('node:path');
const { ChannelType, PermissionsBitField, OverwriteType } = require('discord.js');
const db = require('./db');
const { normalize, config } = require('./util');

const TYPES = {
  text: ChannelType.GuildText,
  announcement: ChannelType.GuildAnnouncement,
  voice: ChannelType.GuildVoice,
  stage: ChannelType.GuildStageVoice,
  forum: ChannelType.GuildForum,
  category: ChannelType.GuildCategory,
};
const TYPE_NAMES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [v, k]));
const TEXTUAL = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

// ---------------------------------------------------------------------------
// Validation (aussi utilisée par `npm run check`)
// ---------------------------------------------------------------------------
function validate(struct) {
  const errors = [];
  const warnings = [];
  const flags = PermissionsBitField.Flags;
  const roleKeys = new Set();
  const checkPerms = (list, where) => {
    for (const p of list || []) if (!(p in flags)) errors.push(`${where} : permission inconnue « ${p} »`);
  };

  if (!Array.isArray(struct.roles)) errors.push('« roles » doit être une liste');
  if (!Array.isArray(struct.categories)) errors.push('« categories » doit être une liste');
  if (errors.length) return { errors, warnings };

  for (const r of struct.roles) {
    if (!r.key || !r.name) { errors.push(`Rôle sans key/name : ${JSON.stringify(r)}`); continue; }
    if (roleKeys.has(r.key)) errors.push(`Rôle : key en double « ${r.key} »`);
    roleKeys.add(r.key);
    checkPerms(r.permissions, `Rôle ${r.key}`);
    if (r.color && !/^#?[0-9a-f]{6}$/i.test(r.color)) errors.push(`Rôle ${r.key} : couleur invalide « ${r.color} »`);
  }
  checkPerms(struct.everyonePermissions, '@everyone');
  if (struct.roles.length > 240) errors.push('Discord limite à 250 rôles par serveur');

  const checkRules = (rules, where) => {
    if (!Array.isArray(rules)) { errors.push(`${where} : les permissions doivent être une liste`); return; }
    for (const rule of rules) {
      if (rule.role !== '@everyone' && !roleKeys.has(rule.role)) errors.push(`${where} : rôle inconnu « ${rule.role} »`);
      checkPerms(rule.allow, where);
      checkPerms(rule.deny, where);
    }
  };
  const presets = struct.presets || {};
  for (const [name, rules] of Object.entries(presets)) if (!name.startsWith('_')) checkRules(rules, `Preset ${name}`);

  const resolveRef = (item, where) => {
    if (item.overwrites) checkRules(item.overwrites, where);
    if (item.permissions && !presets[item.permissions]) errors.push(`${where} : preset inconnu « ${item.permissions} »`);
  };

  const keys = new Set();
  let total = 0;
  for (const cat of struct.categories) {
    if (!cat.key) { errors.push(`Catégorie sans key : ${cat.name}`); continue; }
    if (keys.has(cat.key)) errors.push(`Key en double « ${cat.key} »`);
    keys.add(cat.key);
    if (cat.name) { total++; resolveRef(cat, `Catégorie ${cat.key}`); }
    if ((cat.channels || []).length > 50) errors.push(`Catégorie ${cat.key} : 50 salons maximum`);
    for (const ch of cat.channels || []) {
      total++;
      if (!ch.key || !ch.name) { errors.push(`Salon sans key/name dans ${cat.key}`); continue; }
      if (keys.has(ch.key)) errors.push(`Key en double « ${ch.key} »`);
      keys.add(ch.key);
      if (!((ch.type || 'text') in TYPES) || ch.type === 'category') errors.push(`Salon ${ch.key} : type inconnu « ${ch.type} »`);
      resolveRef(ch, `Salon ${ch.key}`);
      if (ch.name.length > 100) errors.push(`Salon ${ch.key} : nom > 100 caractères`);
    }
  }
  if (total > 500) errors.push('Discord limite à 500 salons par serveur');
  return { errors, warnings };
}

// ---------------------------------------------------------------------------
// Outils
// ---------------------------------------------------------------------------
function hexColor(c) {
  if (!c) return 0;
  return parseInt(String(c).replace('#', ''), 16);
}

function bits(list) {
  return PermissionsBitField.resolve(list || []);
}

function typeCompatible(specType, actualType) {
  const want = TYPES[specType || 'text'];
  if (TEXTUAL.includes(want)) return TEXTUAL.includes(actualType);
  return want === actualType;
}

/** Comparaison des permissions de salon (rôles uniquement). */
function sameOverwrites(channel, desired) {
  const current = new Map();
  for (const ow of channel.permissionOverwrites.cache.values()) {
    if (ow.type !== OverwriteType.Role) continue;
    if (ow.allow.bitfield === 0n && ow.deny.bitfield === 0n) continue;
    current.set(ow.id, `${ow.allow.bitfield}/${ow.deny.bitfield}`);
  }
  const want = new Map();
  for (const ow of desired) {
    if (ow.type !== OverwriteType.Role) continue;
    if (ow.allow === 0n && ow.deny === 0n) continue;
    want.set(ow.id, `${ow.allow}/${ow.deny}`);
  }
  if (current.size !== want.size) return false;
  for (const [id, v] of want) if (current.get(id) !== v) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Application
// ---------------------------------------------------------------------------
/**
 * @param {import('discord.js').Guild} guild
 * @param {object} struct  contenu de structure.json
 * @param {{dryRun?: boolean, prune?: boolean, onProgress?: (msg:string)=>void}} opts
 */
async function apply(guild, struct, opts = {}) {
  const { dryRun = false, prune = false, onProgress = () => {} } = opts;
  const reason = 'Structure du serveur (/setup)';
  const report = { created: [], updated: [], deleted: [], unchanged: 0, warnings: [] };
  const store = db.get();

  await guild.roles.fetch();
  await guild.channels.fetch();
  const me = guild.members.me || (await guild.members.fetchMe());
  // Comparaison au moment de l'action (les positions bougent à chaque création de rôle).
  const canManage = (r) => !r.managed && r.id !== guild.id && me.roles.highest.comparePositionTo(r) > 0;

  // ---------------- Rôles ----------------
  onProgress('Rôles…');
  const roleMap = new Map(); // key -> Role (ou objet fictif en aperçu)
  const claimedRoles = new Set();

  const findRole = (spec) => {
    const byId = guild.roles.cache.get(store.ids.roles[spec.key]);
    if (byId && !claimedRoles.has(byId.id)) return byId;
    const exact = guild.roles.cache.find((r) => r.name === spec.name && !r.managed && !claimedRoles.has(r.id));
    if (exact) return exact;
    const wanted = [spec.name, ...(spec.aliases || [])].map(normalize);
    return guild.roles.cache.find((r) => !r.managed && r.id !== guild.id && !claimedRoles.has(r.id) && wanted.includes(normalize(r.name)));
  };

  for (const spec of struct.roles) {
    const data = {
      name: spec.name,
      colors: { primaryColor: hexColor(spec.color) },
      hoist: !!spec.hoist,
      mentionable: !!spec.mentionable,
      permissions: bits(spec.permissions),
    };
    const existing = findRole(spec);
    if (existing) {
      claimedRoles.add(existing.id);
      roleMap.set(spec.key, existing);
      const diff = [];
      if (existing.name !== data.name) diff.push(`nom « ${existing.name} »`);
      if (existing.colors.primaryColor !== data.colors.primaryColor) diff.push('couleur');
      if (existing.hoist !== data.hoist) diff.push('affichage séparé');
      if (existing.mentionable !== data.mentionable) diff.push('mentionnable');
      if (existing.permissions.bitfield !== data.permissions) diff.push('permissions');
      if (!diff.length) { report.unchanged++; continue; }
      if (!canManage(existing)) {
        report.warnings.push(`Rôle « ${existing.name} » au-dessus du bot : impossible de le modifier (${diff.join(', ')}). Monte le rôle du bot tout en haut.`);
        continue;
      }
      report.updated.push(`🎭 ${spec.name} — ${diff.join(', ')}`);
      if (!dryRun) await existing.edit({ ...data, reason });
    } else {
      report.created.push(`🎭 ${spec.name}`);
      if (dryRun) roleMap.set(spec.key, { id: `nouveau:${spec.key}`, name: spec.name, fake: true });
      else {
        try {
          const created = await guild.roles.create({ ...data, reason });
          claimedRoles.add(created.id);
          roleMap.set(spec.key, created);
        }
        catch (err) { report.warnings.push(`Rôle « ${spec.name} » : création impossible — ${err.message}`); }
      }
    }
  }

  if (struct.everyonePermissions) {
    const want = bits(struct.everyonePermissions);
    if (guild.roles.everyone.permissions.bitfield !== want) {
      report.updated.push('🎭 @everyone — permissions');
      if (!dryRun) await guild.roles.everyone.setPermissions(want, reason);
    }
  }

  // Ordre des rôles : ceux de la structure en haut (sous le bot), dans l'ordre du fichier.
  if (!dryRun) {
    onProgress('Ordre des rôles…');
    const ordered = struct.roles.map((r) => roleMap.get(r.key)).filter((r) => r && !r.fake && canManage(r));
    const others = guild.roles.cache
      .filter((r) => canManage(r) && !ordered.some((o) => o.id === r.id))
      .sort((a, b) => b.position - a.position);
    const all = [...ordered, ...others.values()];
    const positions = all.map((r, i) => ({ role: r.id, position: all.length - i }));
    try {
      await guild.roles.setPositions(positions);
    } catch (err) {
      report.warnings.push(`Ordre des rôles non appliqué : ${err.message}`);
    }
  }

  // ---------------- Résolution des permissions ----------------
  const presets = struct.presets || {};
  const resolveRules = (rules, where) => {
    const out = [];
    for (const rule of rules || []) {
      const target = rule.role === '@everyone' ? guild.roles.everyone : roleMap.get(rule.role);
      if (!target) { report.warnings.push(`${where} : rôle « ${rule.role} » introuvable, règle ignorée`); continue; }
      out.push({ id: target.id, type: OverwriteType.Role, allow: bits(rule.allow), deny: bits(rule.deny), fake: !!target.fake });
    }
    return out;
  };
  const rulesOf = (item, fallback, where) => {
    if (item.overwrites) return resolveRules(item.overwrites, where);
    if (item.permissions) return resolveRules(presets[item.permissions], where);
    return fallback;
  };
  // Garde les permissions individuelles (membres) déjà posées sur un salon.
  const withMemberOverwrites = (channel, desired) => {
    const list = desired.filter((o) => !o.fake).map(({ fake, ...o }) => o);
    if (!channel) return list;
    for (const ow of channel.permissionOverwrites.cache.values()) {
      if (ow.type === OverwriteType.Member) list.push({ id: ow.id, type: OverwriteType.Member, allow: ow.allow.bitfield, deny: ow.deny.bitfield });
    }
    return list;
  };

  // ---------------- Salons ----------------
  const claimed = new Set();
  const keyToChannel = new Map();
  const positionPlan = [];

  const findChannel = (spec, typeName, parentId) => {
    const pool = guild.channels.cache.filter((c) => !claimed.has(c.id) && !c.isThread());
    const byId = pool.get(store.ids.channels[spec.key]);
    if (byId && typeCompatible(typeName, byId.type)) return byId;
    const ok = (c) => typeCompatible(typeName, c.type);
    const exact = pool.filter((c) => ok(c) && c.name === spec.name);
    if (exact.size) return exact.find((c) => c.parentId === parentId) || exact.first();
    const wanted = [spec.name, ...(spec.aliases || [])].map(normalize);
    const loose = pool.filter((c) => ok(c) && wanted.includes(normalize(c.name)));
    return loose.find((c) => c.parentId === parentId) || loose.first();
  };

  const hasNews = guild.features.includes('COMMUNITY') || guild.features.includes('NEWS');
  const upsert = async (spec, typeName, parent, desiredRules, label) => {
    let type = TYPES[typeName];
    const parentId = parent?.id && !parent.fake ? parent.id : null;
    const existing = findChannel(spec, typeName, parentId);
    const isText = TEXTUAL.includes(type) || type === ChannelType.GuildForum;
    const isVoice = type === ChannelType.GuildVoice || type === ChannelType.GuildStageVoice;

    if (existing) {
      claimed.add(existing.id);
      keyToChannel.set(spec.key, existing);
      const edit = {};
      const diff = [];
      if (existing.name !== spec.name) { edit.name = spec.name; diff.push(`nom « ${existing.name} »`); }
      if (typeName !== 'category' && (existing.parentId || null) !== (parent?.fake ? 'nouveau' : parentId)) {
        edit.parent = parentId; edit.lockPermissions = false; diff.push('catégorie');
      }
      if (isText && spec.topic !== undefined && (existing.topic || '') !== spec.topic) { edit.topic = spec.topic; diff.push('description'); }
      if (isText && spec.slowmode !== undefined && existing.rateLimitPerUser !== spec.slowmode) { edit.rateLimitPerUser = spec.slowmode; diff.push('mode lent'); }
      if (spec.nsfw !== undefined && !!existing.nsfw !== !!spec.nsfw) { edit.nsfw = !!spec.nsfw; diff.push('NSFW'); }
      if (isVoice && spec.userLimit !== undefined && existing.userLimit !== spec.userLimit) { edit.userLimit = spec.userLimit; diff.push('limite'); }
      if (existing.type !== type && TEXTUAL.includes(type)) {
        if (hasNews) { edit.type = type; diff.push(`type → ${typeName}`); }
        else if (type === ChannelType.GuildAnnouncement) report.warnings.push(`${label} : salon d'annonces impossible sans la Communauté activée, gardé en salon texte`);
      }
      if (!sameOverwrites(existing, desiredRules) || desiredRules.some((o) => o.fake)) {
        edit.permissionOverwrites = withMemberOverwrites(existing, desiredRules);
        diff.push('permissions');
      }
      if (!diff.length) { report.unchanged++; return existing; }
      report.updated.push(`${label} — ${diff.join(', ')}`);
      if (!dryRun) {
        try { await existing.edit({ ...edit, reason }); }
        catch (err) { report.warnings.push(`${label} : ${err.message}`); }
      }
      return existing;
    }

    report.created.push(label);
    if (dryRun) {
      const fake = { id: `nouveau:${spec.key}`, name: spec.name, fake: true };
      keyToChannel.set(spec.key, fake);
      return fake;
    }
    if (type === ChannelType.GuildAnnouncement && !hasNews) {
      type = ChannelType.GuildText;
      report.warnings.push(`${label} : créé en salon texte (les salons d'annonces demandent la Communauté Discord)`);
    }
    const created = await guild.channels.create({
      name: spec.name,
      type,
      parent: parentId,
      topic: isText ? spec.topic : undefined,
      nsfw: spec.nsfw,
      rateLimitPerUser: isText ? spec.slowmode : undefined,
      userLimit: isVoice ? spec.userLimit : undefined,
      permissionOverwrites: withMemberOverwrites(null, desiredRules),
      reason,
    }).catch((err) => {
      report.warnings.push(`${label} : création impossible — ${err.message}`);
      return null;
    });
    if (!created) return null;
    claimed.add(created.id);
    keyToChannel.set(spec.key, created);
    return created;
  };

  for (const [ci, cat] of struct.categories.entries()) {
    let parent = null;
    let catRules = [];
    if (cat.name) {
      onProgress(`Catégorie ${cat.name}…`);
      catRules = rulesOf(cat, [], `Catégorie ${cat.key}`);
      parent = await upsert(cat, 'category', null, catRules, `📁 ${cat.name}`);
      positionPlan.push({ item: parent, position: ci });
    }
    for (const [i, ch] of (cat.channels || []).entries()) {
      const typeName = ch.type || 'text';
      const rules = rulesOf(ch, catRules, `Salon ${ch.key}`);
      const icon = typeName === 'voice' || typeName === 'stage' ? '🔊' : '#';
      const created = await upsert(ch, typeName, parent, rules, `${icon} ${ch.name}`);
      positionPlan.push({ item: created, position: i });
    }
  }

  // Positions (une seule requête pour tout le serveur)
  if (!dryRun) {
    onProgress('Ordre des salons…');
    const list = positionPlan.filter((p) => p.item && !p.item.fake).map((p) => ({ channel: p.item.id, position: p.position }));
    try { await guild.channels.setPositions(list); }
    catch (err) { report.warnings.push(`Ordre des salons non appliqué : ${err.message}`); }
  }

  // ---------------- Nettoyage (optionnel) ----------------
  if (prune) {
    onProgress('Nettoyage…');
    const ticketCat = keyToChannel.get(config.tickets?.categoryKey);
    const protectedIds = new Set([
      ...Object.keys(store.tempVoices),
      guild.rulesChannelId, guild.publicUpdatesChannelId, guild.safetyAlertsChannelId,
    ].filter(Boolean));
    const doomed = guild.channels.cache
      .filter((c) => !claimed.has(c.id) && !c.isThread() && !protectedIds.has(c.id))
      .filter((c) => !(ticketCat && c.parentId === ticketCat.id)) // on ne touche jamais aux tickets ouverts
      .sort((a, b) => (a.type === ChannelType.GuildCategory) - (b.type === ChannelType.GuildCategory));
    for (const c of doomed.values()) {
      report.deleted.push(`${c.type === ChannelType.GuildCategory ? '📁' : '#'} ${c.name}`);
      if (!dryRun) {
        try { await c.delete(reason); }
        catch (err) { report.warnings.push(`Suppression de « ${c.name} » impossible : ${err.message}`); }
      }
    }
    for (const id of protectedIds) {
      const c = guild.channels.cache.get(id);
      if (c && !claimed.has(c.id) && !Object.keys(store.tempVoices).includes(id)) {
        report.warnings.push(`« ${c.name} » est un salon obligatoire de la Communauté Discord : conservé`);
      }
    }
    const keep = new Set((config.keepRoles || []).map(normalize));
    for (const r of guild.roles.cache.values()) {
      if (claimedRoles.has(r.id) || !canManage(r) || r.tags?.premiumSubscriberRole || keep.has(normalize(r.name))) continue;
      report.deleted.push(`🎭 ${r.name}`);
      if (!dryRun) {
        try { await r.delete(reason); }
        catch (err) { report.warnings.push(`Suppression du rôle « ${r.name} » impossible : ${err.message}`); }
      }
    }
  }

  // ---------------- Mémorisation des ids ----------------
  if (!dryRun) {
    for (const [k, r] of roleMap) if (!r.fake) store.ids.roles[k] = r.id;
    for (const [k, c] of keyToChannel) if (c && !c.fake) store.ids.channels[k] = c.id;
    db.save();
  }
  return report;
}

// ---------------------------------------------------------------------------
// Export : transforme un serveur existant en structure.json
// (pratique pour copier un serveur créé depuis un modèle, ou faire une sauvegarde)
// ---------------------------------------------------------------------------
function slug(name, used) {
  let base = normalize(name).replace(/\s+/g, '_') || 'element';
  let key = base;
  let n = 2;
  while (used.has(key)) key = `${base}_${n++}`;
  used.add(key);
  return key;
}

function exportGuild(guild) {
  const usedRole = new Set();
  const roleKeyById = new Map([[guild.id, '@everyone']]);
  const roles = guild.roles.cache
    .filter((r) => r.id !== guild.id && !r.managed)
    .sort((a, b) => b.position - a.position)
    .map((r) => {
      const key = slug(r.name, usedRole);
      roleKeyById.set(r.id, key);
      const out = { key, name: r.name, color: r.hexColor === '#000000' ? null : r.hexColor, hoist: r.hoist, mentionable: r.mentionable, permissions: r.permissions.toArray() };
      if (!out.color) delete out.color;
      return out;
    });

  const owOf = (channel) => channel.permissionOverwrites.cache
    .filter((o) => o.type === OverwriteType.Role && roleKeyById.has(o.id))
    .map((o) => {
      const rule = { role: roleKeyById.get(o.id) };
      if (o.allow.bitfield) rule.allow = o.allow.toArray();
      if (o.deny.bitfield) rule.deny = o.deny.toArray();
      return rule;
    });

  const usedCh = new Set();
  const chOut = (c) => {
    const out = { key: slug(c.name, usedCh), name: c.name, type: TYPE_NAMES[c.type] || 'text' };
    if (c.topic) out.topic = c.topic;
    if (c.nsfw) out.nsfw = true;
    if (c.rateLimitPerUser) out.slowmode = c.rateLimitPerUser;
    if (c.userLimit) out.userLimit = c.userLimit;
    if (!c.permissionsLocked || !c.parent) out.overwrites = owOf(c);
    return out;
  };
  const sortPos = (a, b) => (a.type === ChannelType.GuildVoice || a.type === ChannelType.GuildStageVoice) - (b.type === ChannelType.GuildVoice || b.type === ChannelType.GuildStageVoice) || a.rawPosition - b.rawPosition;
  const supported = (c) => TYPE_NAMES[c.type] && c.type !== ChannelType.GuildCategory;

  const categories = [];
  const orphans = guild.channels.cache.filter((c) => !c.parentId && supported(c)).sort(sortPos);
  if (orphans.size) categories.push({ key: 'sans_categorie', name: null, channels: orphans.map(chOut) });
  for (const cat of guild.channels.cache.filter((c) => c.type === ChannelType.GuildCategory).sort((a, b) => a.rawPosition - b.rawPosition).values()) {
    categories.push({
      key: slug(cat.name, usedCh),
      name: cat.name,
      overwrites: owOf(cat),
      channels: guild.channels.cache.filter((c) => c.parentId === cat.id && supported(c)).sort(sortPos).map(chOut),
    });
  }

  return {
    _aide: `Export de « ${guild.name} » le ${new Date().toLocaleString('fr-FR')}. Modifiable puis réimportable avec /setup importer.`,
    everyonePermissions: guild.roles.everyone.permissions.toArray(),
    roles,
    presets: {},
    categories,
  };
}

/** Sauvegarde automatique avant chaque application réelle. */
function backup(guild) {
  const dir = path.join(db.DATA_DIR, 'sauvegardes');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${guild.id}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify(exportGuild(guild), null, 2));
  return file;
}

function formatReport(report, { dryRun } = {}) {
  const section = (title, list, max = 25) => {
    if (!list.length) return '';
    const shown = list.slice(0, max).map((l) => `• ${l}`).join('\n');
    const more = list.length > max ? `\n… et ${list.length - max} autre(s)` : '';
    return `**${title} (${list.length})**\n${shown}${more}\n\n`;
  };
  const head = dryRun ? '🔍 **Aperçu : rien n\'a encore été modifié.**\n\n' : '✅ **Structure appliquée.**\n\n';
  let text = head
    + section(dryRun ? '➕ Sera créé' : '➕ Créé', report.created)
    + section(dryRun ? '✏️ Sera modifié' : '✏️ Modifié', report.updated)
    + section(dryRun ? '🗑️ Sera supprimé' : '🗑️ Supprimé', report.deleted)
    + section('⚠️ Avertissements', report.warnings, 10)
    + `➖ Déjà conforme : ${report.unchanged}`;
  return text;
}

module.exports = { validate, apply, exportGuild, backup, formatReport, TYPES };
