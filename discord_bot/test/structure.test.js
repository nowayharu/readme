// Tests du moteur de structure sur un faux serveur (voir fake-discord.js).
process.env.DATA_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'botrp-'));

const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { createGuild } = require('./fake-discord');
const engine = require('../src/lib/structure');
const util = require('../src/lib/util');
const db = require('../src/lib/db');

const STRUCT = util.structure;

function resetIds() {
  const s = db.get();
  s.ids = { roles: {}, channels: {} };
}

// Un serveur "existant" un peu en désordre, comme celui qu'on veut refaire.
function messyGuild(opts) {
  let ids = {};
  const env = createGuild((api) => {
    ids.adminRole = api.role({ name: 'Admin', position: 3 }).id;
    ids.membreRole = api.role({ name: 'Membre', position: 2 }).id;
    ids.oldRole = api.role({ name: 'Vieux rôle inutile', position: 1 }).id;
    ids.oldCat = api.channel({ type: 4, name: 'Général' }).id;
    ids.general = api.channel({ type: 0, name: 'général', parent_id: ids.oldCat }).id;
    ids.rules = api.channel({ type: 0, name: 'règlement', parent_id: ids.oldCat }).id;
    ids.voice = api.channel({ type: 2, name: 'Général', parent_id: ids.oldCat }).id;
    ids.junk = api.channel({ type: 0, name: 'vieux-salon-random' }).id;
  }, opts);
  return { ...env, ids };
}

test('validation : la structure fournie est valide', () => {
  const { errors } = engine.validate(STRUCT);
  assert.deepEqual(errors, []);
});

test('validation : détecte les erreurs courantes', () => {
  const bad = {
    roles: [{ key: 'a', name: 'A', permissions: ['PasUnePermission'] }, { key: 'a', name: 'B' }],
    presets: { p: [{ role: 'inconnu', allow: ['ViewChannel'] }] },
    categories: [{ key: 'c', name: 'C', permissions: 'absent', channels: [{ key: 'x', name: 'x', type: 'bizarre' }] }],
  };
  const { errors } = engine.validate(bad);
  assert.ok(errors.some((e) => e.includes('PasUnePermission')));
  assert.ok(errors.some((e) => e.includes('key en double')));
  assert.ok(errors.some((e) => e.includes('rôle inconnu « inconnu »')));
  assert.ok(errors.some((e) => e.includes('preset inconnu')));
  assert.ok(errors.some((e) => e.includes('type inconnu')));
});

test('aperçu : ne modifie rien', async () => {
  resetIds();
  const { guild, api } = messyGuild();
  const before = JSON.stringify([...api.roles.values(), ...api.channels.values()]);
  const report = await engine.apply(guild, STRUCT, { dryRun: true, prune: true });
  assert.equal(JSON.stringify([...api.roles.values(), ...api.channels.values()]), before);
  assert.ok(api.calls.every((c) => c.method === 'get'), 'aucun appel en écriture');
  assert.ok(report.created.length > 40);
  assert.ok(report.updated.some((l) => l.includes('Administrateur') && l.includes('nom « Admin »')));
  assert.ok(report.deleted.some((l) => l.includes('vieux-salon-random')));
  assert.ok(report.deleted.some((l) => l.includes('Vieux rôle inutile')));
});

test('application : reprend l\'existant, crée le reste, puis est idempotente', async () => {
  resetIds();
  const { guild, api, ids } = messyGuild();
  const report = await engine.apply(guild, STRUCT, { prune: false });
  assert.deepEqual(report.warnings.filter((w) => !w.includes('Communauté')), []);

  // Les salons existants sont repris (même id = historique conservé) et renommés
  const general = guild.channels.cache.get(ids.general);
  assert.equal(general.name, '💬・général');
  assert.equal(general.parent.name, '💬 COMMUNAUTÉ');
  assert.equal(guild.channels.cache.get(ids.rules).name, '📜・règlement');
  // Le vocal "Général" n'est pas confondu avec le salon texte "général"
  assert.equal(guild.channels.cache.get(ids.voice).name, '🔊 Général');
  assert.equal(guild.roles.cache.get(ids.adminRole).name, '🛡️ Administrateur');
  assert.equal(guild.roles.cache.get(ids.membreRole).name, '🌸 Citoyen');

  // Toutes les catégories/salons/rôles de la structure existent
  for (const key of util.channelSpecs().keys()) assert.ok(util.channel(guild, key), `salon ${key}`);
  for (const key of util.roleSpecs().keys()) assert.ok(util.role(guild, key), `rôle ${key}`);

  // Sans Communauté, les salons d'annonces deviennent des salons texte
  assert.equal(util.channel(guild, 'annonces').type, ChannelType.GuildText);

  // Permissions : #général invisible pour @everyone, visible pour les citoyens
  const membre = util.role(guild, 'membre');
  const owEveryone = general.permissionOverwrites.cache.get(guild.id);
  const owMembre = general.permissionOverwrites.cache.get(membre.id);
  assert.ok(owEveryone.deny.has(PermissionFlagsBits.ViewChannel));
  assert.ok(owMembre.allow.has(PermissionFlagsBits.SendMessages));
  // Le règlement est lisible par tous, mais en lecture seule
  const rules = util.channel(guild, 'reglement');
  assert.ok(rules.permissionOverwrites.cache.get(guild.id).allow.has(PermissionFlagsBits.ViewChannel));
  assert.ok(rules.permissionOverwrites.cache.get(guild.id).deny.has(PermissionFlagsBits.SendMessages));

  // Ordre des rôles : fondateur au-dessus d'admin, tous sous le bot
  const pos = (k) => util.role(guild, k).position;
  assert.ok(pos('fondateur') > pos('admin') && pos('admin') > pos('moderateur') && pos('moderateur') > pos('membre'));
  assert.ok(pos('fondateur') < guild.members.me.roles.highest.position);

  // Rien supprimé sans « nettoyer »
  assert.ok(guild.channels.cache.has(ids.junk));
  assert.ok(guild.roles.cache.has(ids.oldRole));

  // Deuxième passage : plus rien à faire
  const again = await engine.apply(guild, STRUCT, { dryRun: true });
  assert.deepEqual(again.created, []);
  assert.deepEqual(again.updated, []);
});

test('nettoyage : supprime l\'inutile mais jamais les tickets ouverts', async () => {
  resetIds();
  const { guild, api, ids } = messyGuild();
  await engine.apply(guild, STRUCT, {});
  const ticketCat = util.channel(guild, 'cat_tickets');
  const ticket = api.channel({ type: 0, name: '🎧・support-0001', parent_id: ticketCat.id });
  guild.client.channels._add(ticket, guild);

  const report = await engine.apply(guild, STRUCT, { prune: true });
  assert.ok(!guild.channels.cache.has(ids.junk), 'salon inutile supprimé');
  assert.ok(!guild.channels.cache.has(ids.oldCat), 'ancienne catégorie supprimée');
  assert.ok(!guild.roles.cache.has(ids.oldRole), 'rôle inutile supprimé');
  assert.ok(guild.channels.cache.has(ticket.id), 'ticket conservé');
  assert.ok(guild.roles.cache.some((r) => r.name === 'MonBot'), 'rôle du bot conservé');
  assert.ok(report.deleted.length >= 3);
});

test('nettoyage en une seule passe : ne supprime pas ce qui vient d\'être créé', async () => {
  resetIds();
  const { guild } = createGuild();
  await engine.apply(guild, STRUCT, { prune: true });
  for (const key of util.roleSpecs().keys()) assert.ok(util.role(guild, key), `rôle ${key}`);
  for (const key of util.channelSpecs().keys()) assert.ok(util.channel(guild, key), `salon ${key}`);
});

test('Communauté activée : vrais salons d\'annonces', async () => {
  resetIds();
  const { guild } = messyGuild({ features: ['COMMUNITY'] });
  await engine.apply(guild, STRUCT, {});
  assert.equal(util.channel(guild, 'annonces').type, ChannelType.GuildAnnouncement);
});

test('export → import : copie fidèle d\'un serveur vers un autre', async () => {
  resetIds();
  const source = messyGuild();
  await engine.apply(source.guild, STRUCT, { prune: true });
  const exported = engine.exportGuild(source.guild);
  assert.deepEqual(engine.validate(exported).errors, []);

  resetIds();
  const target = createGuild();
  const report = await engine.apply(target.guild, exported, { prune: true });
  assert.deepEqual(report.warnings.filter((w) => !w.includes('Communauté')), []);
  const reexported = engine.exportGuild(target.guild);

  const shape = (s) => ({
    roles: s.roles.map((r) => [r.name, r.color, r.hoist, [...r.permissions].sort().join()]),
    cats: s.categories.map((c) => [c.name, (c.overwrites || []).length, c.channels.map((ch) => [ch.name, ch.type, ch.topic || '', (ch.overwrites || []).length])]),
  });
  assert.deepEqual(shape(reexported), shape(exported));
});
