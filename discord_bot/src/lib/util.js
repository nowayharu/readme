const fs = require('node:fs');
const path = require('node:path');
const { EmbedBuilder, PermissionsBitField } = require('discord.js');
const db = require('./db');

const CONFIG_DIR = path.join(__dirname, '..', '..', 'config');

function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(CONFIG_DIR, file), 'utf8'));
}

const config = readJson('config.json');
let structure = readJson('structure.json');

function reloadStructure() {
  structure = readJson('structure.json');
  return structure;
}

/** Normalise un nom de salon/rôle : sans emoji, sans séparateur, sans accent, minuscules. */
function normalize(name) {
  return String(name)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
}

/** Index key -> spec de salon (catégories incluses) à partir de structure.json. */
function channelSpecs() {
  const map = new Map();
  for (const cat of structure.categories) {
    map.set(cat.key, { ...cat, type: 'category' });
    for (const ch of cat.channels || []) map.set(ch.key, { ...ch, parentKey: cat.key });
  }
  return map;
}

function roleSpecs() {
  return new Map(structure.roles.map((r) => [r.key, r]));
}

/** Retrouve un salon à partir de sa key : id mémorisé par /setup, sinon par nom. */
function channel(guild, key) {
  if (!key || !guild) return null;
  const id = db.get().ids.channels[key];
  if (id) {
    const c = guild.channels.cache.get(id);
    if (c) return c;
  }
  const spec = channelSpecs().get(key);
  if (!spec) return guild.channels.cache.get(key) || null; // on accepte aussi un id brut
  const wanted = [spec.name, ...(spec.aliases || [])].map(normalize);
  return guild.channels.cache.find((c) => wanted.includes(normalize(c.name))) || null;
}

function role(guild, key) {
  if (!key || !guild) return null;
  if (key === '@everyone') return guild.roles.everyone;
  const id = db.get().ids.roles[key];
  if (id) {
    const r = guild.roles.cache.get(id);
    if (r) return r;
  }
  const spec = roleSpecs().get(key);
  if (!spec) return guild.roles.cache.get(key) || null;
  const wanted = [spec.name, ...(spec.aliases || [])].map(normalize);
  return guild.roles.cache.find((r) => !r.managed && wanted.includes(normalize(r.name))) || null;
}

function isStaff(member) {
  if (!member) return false;
  if (member.permissions?.has(PermissionsBitField.Flags.Administrator)) return true;
  return config.staffRoleKeys.some((k) => {
    const r = role(member.guild, k);
    return r && member.roles.cache.has(r.id);
  });
}

function hasAnyRole(member, keys = []) {
  if (!member) return false;
  if (member.permissions?.has(PermissionsBitField.Flags.Administrator)) return true;
  return keys.some((k) => {
    const r = role(member.guild, k);
    return r && member.roles.cache.has(r.id);
  });
}

function embed(opts = {}) {
  const e = new EmbedBuilder().setColor(opts.color || config.color).setTimestamp();
  if (config.footer) e.setFooter({ text: config.footer, iconURL: config.logoUrl || undefined });
  if (opts.title) e.setTitle(opts.title);
  if (opts.description) e.setDescription(opts.description);
  return e;
}

const COLORS = { ok: '#2DC653', error: '#E63946', warn: '#FCBF49', info: '#4CC9F0' };

/** Réponse éphémère rapide, qui marche que l'interaction soit déjà différée ou non. */
async function reply(interaction, content, { ephemeral = true, color } = {}) {
  const payload = typeof content === 'string'
    ? { embeds: [embed({ description: content, color })] }
    : content;
  if (ephemeral) payload.flags = 64; // MessageFlags.Ephemeral
  if (interaction.deferred || interaction.replied) {
    delete payload.flags;
    return interaction.editReply(payload);
  }
  return interaction.reply(payload);
}

const ok = (i, msg) => reply(i, `✅ ${msg}`, { color: COLORS.ok });
const fail = (i, msg) => reply(i, `❌ ${msg}`, { color: COLORS.error });

/** "10m", "2h", "1j", "3d", "1sem", "45s" ou combinaisons "1h30m". Retourne des ms ou null. */
function parseDuration(input) {
  if (!input) return null;
  const units = { s: 1e3, sec: 1e3, m: 6e4, min: 6e4, h: 36e5, j: 864e5, d: 864e5, sem: 6048e5, w: 6048e5 };
  const re = /(\d+(?:[.,]\d+)?)\s*(sem|sec|min|s|m|h|j|d|w)/gi;
  let total = 0;
  let matched = '';
  for (const m of String(input).matchAll(re)) {
    total += parseFloat(m[1].replace(',', '.')) * units[m[2].toLowerCase()];
    matched += m[0];
  }
  if (!total || matched.replace(/\s/g, '').length !== String(input).replace(/\s/g, '').length) return null;
  return Math.round(total);
}

function formatDuration(ms) {
  const parts = [];
  const d = Math.floor(ms / 864e5); if (d) parts.push(`${d}j`);
  const h = Math.floor((ms % 864e5) / 36e5); if (h) parts.push(`${h}h`);
  const m = Math.floor((ms % 36e5) / 6e4); if (m) parts.push(`${m}min`);
  const s = Math.floor((ms % 6e4) / 1e3); if (s && !d) parts.push(`${s}s`);
  return parts.join(' ') || '0s';
}

/** Remplace {cle} dans un texte. */
function fill(text, vars) {
  return String(text || '').replace(/\{(\w+)\}/g, (all, k) => (vars[k] !== undefined ? vars[k] : all));
}

function truncate(str, n) {
  str = String(str ?? '');
  return str.length > n ? `${str.slice(0, n - 1)}…` : str;
}

const ts = (date, style = 'f') => `<t:${Math.floor(new Date(date).getTime() / 1000)}:${style}>`;

module.exports = {
  config,
  get structure() { return structure; },
  reloadStructure,
  readJson,
  normalize,
  channelSpecs,
  roleSpecs,
  channel,
  role,
  isStaff,
  hasAnyRole,
  embed,
  COLORS,
  reply,
  ok,
  fail,
  parseDuration,
  formatDuration,
  fill,
  truncate,
  ts,
};
