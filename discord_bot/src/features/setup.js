// /setup : construit le serveur à partir de structure.json et poste tous les panneaux.
const {
  SlashCommandBuilder, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder,
} = require('discord.js');
const engine = require('../lib/structure');
const util = require('../lib/util');
const db = require('../lib/db');
const { log } = require('../lib/logger');

// Plans en attente de confirmation (bouton), par jeton.
const pending = new Map();

const data = new SlashCommandBuilder()
  .setName('setup')
  .setDescription('Construire / synchroniser le serveur')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand((s) => s.setName('apercu').setDescription('Voir ce que le bot va créer/modifier (ne touche à rien)')
    .addBooleanOption((o) => o.setName('nettoyer').setDescription('Inclure la suppression de ce qui n\'est pas dans la structure')))
  .addSubcommand((s) => s.setName('appliquer').setDescription('Appliquer structure.json sur ce serveur (avec confirmation)')
    .addBooleanOption((o) => o.setName('nettoyer').setDescription('Supprimer aussi les salons/rôles absents de la structure (DANGEREUX)')))
  .addSubcommand((s) => s.setName('panneaux').setDescription('Poster/mettre à jour tous les panneaux (règlement, tickets, whitelist, rôles, statut)'))
  .addSubcommand((s) => s.setName('exporter').setDescription('Exporter la structure actuelle de ce serveur en fichier JSON'))
  .addSubcommand((s) => s.setName('importer').setDescription('Appliquer une structure JSON envoyée en pièce jointe')
    .addAttachmentOption((o) => o.setName('fichier').setDescription('Fichier .json (ex : export d\'un autre serveur)').setRequired(true))
    .addBooleanOption((o) => o.setName('nettoyer').setDescription('Supprimer ce qui n\'est pas dans le fichier (DANGEREUX)')))
  .addSubcommand((s) => s.setName('verifier').setDescription('Vérifier la configuration : salons/rôles manquants, permissions du bot'));

function confirmRow(token, prune) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`setup:go:${token}`).setLabel(prune ? 'Appliquer ET supprimer' : 'Appliquer').setStyle(prune ? ButtonStyle.Danger : ButtonStyle.Success).setEmoji(prune ? '⚠️' : '✅'),
    new ButtonBuilder().setCustomId(`setup:cancel:${token}`).setLabel('Annuler').setStyle(ButtonStyle.Secondary),
  );
}

async function preview(interaction, struct, prune, askConfirm) {
  const check = engine.validate(struct);
  if (check.errors.length) {
    return util.fail(interaction, `La structure contient des erreurs :\n${check.errors.slice(0, 15).map((e) => `• ${e}`).join('\n')}`);
  }
  const report = await engine.apply(interaction.guild, struct, { dryRun: true, prune });
  const text = engine.formatReport(report, { dryRun: true });
  const embeds = [util.embed({ title: '🏗️ Structure du serveur', description: util.truncate(text, 4000) })];
  if (!askConfirm) return interaction.editReply({ embeds });
  const nothing = !report.created.length && !report.updated.length && !report.deleted.length;
  if (nothing) return interaction.editReply({ embeds: [util.embed({ description: '✅ Le serveur est déjà conforme à la structure.', color: util.COLORS.ok })] });
  const token = Math.random().toString(36).slice(2, 10);
  pending.set(token, { struct, prune, userId: interaction.user.id, at: Date.now() });
  setTimeout(() => pending.delete(token), 10 * 60 * 1000);
  return interaction.editReply({ embeds, components: [confirmRow(token, prune)] });
}

async function runApply(interaction, { struct, prune }) {
  const guild = interaction.guild;
  const file = engine.backup(guild);
  let last = 0;
  const onProgress = (msg) => {
    if (Date.now() - last < 3000) return;
    last = Date.now();
    interaction.editReply({ embeds: [util.embed({ description: `⏳ ${msg}\n\n_Sauvegarde faite avant modification : \`${file.split(/[\\/]/).pop()}\`_` })], components: [] }).catch(() => {});
  };
  const report = await engine.apply(guild, struct, { prune, onProgress });
  const text = engine.formatReport(report);
  const embeds = [util.embed({ title: '🏗️ Structure appliquée', description: util.truncate(`${text}\n\nProchaine étape : \`/setup panneaux\``, 4000), color: util.COLORS.ok })];
  // Le salon de la commande a pu être supprimé : on retombe sur les logs / MP.
  await interaction.editReply({ embeds, components: [] }).catch(async () => {
    await interaction.user.send({ embeds }).catch(() => {});
  });
  await log(guild, 'server', { title: '🏗️ /setup appliqué', description: util.truncate(`Par ${interaction.user}\n\n${text}`, 4000) });
}

async function execute(interaction) {
  const sub = interaction.options.getSubcommand();
  const prune = interaction.options.getBoolean('nettoyer') ?? false;

  if (sub === 'verifier') return verify(interaction);

  if (sub === 'exporter') {
    await interaction.deferReply({ flags: 64 });
    const json = JSON.stringify(engine.exportGuild(interaction.guild), null, 2);
    const file = new AttachmentBuilder(Buffer.from(json), { name: `structure-${util.normalize(interaction.guild.name).replace(/\s+/g, '-') || 'serveur'}.json` });
    return interaction.editReply({ content: 'Voici la structure de ce serveur. Tu peux la modifier puis la réimporter sur un autre serveur avec `/setup importer`.', files: [file] });
  }

  if (sub === 'panneaux') {
    await interaction.deferReply({ flags: 64 });
    const results = await postAllPanels(interaction.client, interaction.guild);
    return interaction.editReply({ embeds: [util.embed({ title: '🪧 Panneaux', description: results.join('\n') })] });
  }

  await interaction.deferReply({ flags: 64 });
  let struct = util.reloadStructure();
  if (sub === 'importer') {
    const att = interaction.options.getAttachment('fichier');
    if (!att.name.endsWith('.json') || att.size > 2_000_000) return util.fail(interaction, 'Envoie un fichier .json de moins de 2 Mo.');
    try {
      struct = await (await fetch(att.url)).json();
    } catch {
      return util.fail(interaction, 'Fichier illisible : ce n\'est pas du JSON valide.');
    }
  }
  return preview(interaction, struct, prune, sub !== 'apercu');
}

async function onButton(interaction) {
  const [, action, token] = interaction.customId.split(':');
  const plan = pending.get(token);
  if (!plan) return util.fail(interaction, 'Cet aperçu a expiré, relance la commande.');
  if (plan.userId !== interaction.user.id) return util.fail(interaction, 'Seule la personne qui a lancé la commande peut confirmer.');
  pending.delete(token);
  if (action === 'cancel') return interaction.update({ embeds: [util.embed({ description: 'Annulé, rien n\'a été modifié.' })], components: [] });
  await interaction.update({ embeds: [util.embed({ description: '⏳ Application en cours… (sauvegarde automatique faite avant)' })], components: [] });
  try {
    await runApply(interaction, plan);
  } catch (err) {
    console.error(err);
    await interaction.editReply({ embeds: [util.embed({ description: `❌ Erreur : ${err.message}\n\nUne sauvegarde de l'état précédent est dans \`data/sauvegardes/\`.`, color: util.COLORS.error })] }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Panneaux : chaque module expose buildPanel(guild) ; on poste ou on met à jour le message.
// ---------------------------------------------------------------------------
async function upsertPanel(guild, name, channelKey, payload) {
  const ch = util.channel(guild, channelKey);
  if (!ch?.isTextBased()) return `⚠️ ${name} : salon « ${channelKey} » introuvable (lance /setup appliquer)`;
  const store = db.get();
  const saved = store.panels[name];
  if (saved?.channelId === ch.id) {
    const msg = await ch.messages.fetch(saved.messageId).catch(() => null);
    if (msg) {
      await msg.edit(payload);
      return `✏️ ${name} mis à jour dans ${ch}`;
    }
  }
  const msg = await ch.send(payload);
  store.panels[name] = { channelId: ch.id, messageId: msg.id };
  db.save();
  return `✅ ${name} posté dans ${ch}`;
}

async function postAllPanels(client, guild) {
  const results = [];
  for (const feature of client.features) {
    for (const panel of feature.panels || []) {
      if (panel.enabled === false) continue;
      try {
        results.push(await upsertPanel(guild, panel.name, panel.channel, await panel.build(guild)));
      } catch (err) {
        results.push(`❌ ${panel.name} : ${err.message}`);
      }
    }
  }
  return results;
}

// ---------------------------------------------------------------------------
// /setup verifier
// ---------------------------------------------------------------------------
async function verify(interaction) {
  await interaction.deferReply({ flags: 64 });
  const guild = interaction.guild;
  const lines = [];
  const me = guild.members.me;
  if (!me.permissions.has(PermissionFlagsBits.Administrator)) {
    const perms = ['ManageChannels', 'ManageRoles', 'ManageMessages', 'ModerateMembers', 'KickMembers', 'BanMembers', 'MoveMembers', 'ViewAuditLog', 'EmbedLinks', 'AttachFiles'];
    const missing = perms.filter((p) => !me.permissions.has(PermissionFlagsBits[p]));
    lines.push(missing.length ? `❌ Permissions manquantes au bot : ${missing.join(', ')} (le plus simple : Administrator)` : '✅ Permissions du bot OK');
  } else lines.push('✅ Le bot est administrateur');

  const top = guild.roles.cache.filter((r) => !r.managed && r.id !== guild.id).sort((a, b) => b.position - a.position).first();
  lines.push(top && top.position > me.roles.highest.position
    ? `⚠️ Le rôle du bot est sous « ${top.name} » : monte-le tout en haut dans Paramètres → Rôles`
    : '✅ Rôle du bot bien placé');

  const check = engine.validate(util.structure);
  lines.push(check.errors.length ? `❌ structure.json : ${check.errors.length} erreur(s) — ${check.errors.slice(0, 3).join(' ; ')}` : '✅ structure.json valide');

  const missingCh = [...util.channelSpecs().keys()].filter((k) => !util.channel(guild, k));
  const missingRoles = [...util.roleSpecs().keys()].filter((k) => !util.role(guild, k));
  lines.push(missingCh.length ? `⚠️ ${missingCh.length} salon(s) absent(s) : ${missingCh.slice(0, 10).join(', ')}` : '✅ Tous les salons existent');
  lines.push(missingRoles.length ? `⚠️ ${missingRoles.length} rôle(s) absent(s) : ${missingRoles.slice(0, 10).join(', ')}` : '✅ Tous les rôles existent');

  const cached = guild.members.cache.size;
  lines.push(cached >= guild.memberCount * 0.9
    ? `✅ Membres chargés (${cached}/${guild.memberCount})`
    : `⚠️ Seulement ${cached}/${guild.memberCount} membres chargés : vérifie l'intent « Server Members » dans le portail développeur`);
  lines.push(`ℹ️ Panneaux postés : ${Object.keys(db.get().panels).length}`);
  return interaction.editReply({ embeds: [util.embed({ title: '🩺 Diagnostic', description: lines.join('\n') })] });
}

module.exports = {
  name: 'setup',
  commands: [{ data, execute }],
  buttons: { setup: onButton },
  postAllPanels,
  upsertPanel,
};
