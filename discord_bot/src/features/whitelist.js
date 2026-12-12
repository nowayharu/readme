// Candidatures whitelist : formulaire → salon staff avec boutons Accepter / Refuser → rôle + MP au joueur.
const {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
  LabelBuilder, PermissionFlagsBits, EmbedBuilder,
} = require('discord.js');
const util = require('../lib/util');
const db = require('../lib/db');
const { log } = require('../lib/logger');

const WL = util.config.whitelist;

async function buildPanel(guild) {
  const reglement = util.channel(guild, util.config.verification.channel);
  const e = util.embed({
    title: '📝 Candidature Whitelist',
    description: [
      `Pour jouer sur **${util.config.serverName}**, ta candidature doit être validée par le staff.`,
      '',
      '**Avant de postuler :**',
      `• Lis entièrement le ${reglement || 'règlement'}`,
      '• Prépare l\'histoire de ton personnage (cohérente, sans super-pouvoirs 😉)',
      `• Ton compte Discord doit avoir au moins ${WL.minAccountAgeDays} jours`,
      '',
      `En cas de refus, tu pourras repostuler après **${WL.cooldownHours} h**.`,
      'Réponse en MP. **Ne relance pas le staff**, chaque candidature est lue.',
    ].join('\n'),
  });
  if (util.config.logoUrl) e.setThumbnail(util.config.logoUrl);
  return {
    embeds: [e],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('wl:apply').setLabel('Postuler').setEmoji('📝').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('wl:status').setLabel('Où en est ma candidature ?').setEmoji('🔎').setStyle(ButtonStyle.Secondary),
    )],
  };
}

function reviewButtons(userId, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`wl:accept:${userId}`).setLabel('Accepter').setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(disabled),
    new ButtonBuilder().setCustomId(`wl:refuse:${userId}`).setLabel('Refuser').setEmoji('⛔').setStyle(ButtonStyle.Danger).setDisabled(disabled),
  );
}

async function onApply(interaction) {
  const guild = interaction.guild;
  const r = util.role(guild, WL.roleKey);
  if (r && interaction.member.roles.cache.has(r.id)) return util.ok(interaction, 'Tu es déjà whitelisté, bon jeu ! 🎮');
  const app = db.get().applications[interaction.user.id];
  if (app?.status === 'pending') return util.fail(interaction, 'Ta candidature est déjà en cours d\'examen, patience 🙏');
  if (app?.status === 'refused') {
    const wait = app.lastAt + WL.cooldownHours * 36e5 - Date.now();
    if (wait > 0) return util.fail(interaction, `Ta dernière candidature a été refusée. Tu pourras repostuler ${util.ts(Date.now() + wait, 'R')}.`);
  }
  const age = (Date.now() - interaction.user.createdTimestamp) / 864e5;
  if (age < WL.minAccountAgeDays) return util.fail(interaction, `Ton compte Discord doit avoir au moins ${WL.minAccountAgeDays} jours.`);

  const modal = new ModalBuilder().setCustomId('wl:form').setTitle('Candidature Whitelist');
  for (const q of WL.questions.slice(0, 5)) {
    const input = new TextInputBuilder()
      .setCustomId(q.id)
      .setStyle(q.style === 'paragraph' ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(q.required !== false)
      .setMaxLength(Math.min(q.max || 4000, 4000));
    if (q.min) input.setMinLength(q.min);
    if (q.placeholder) input.setPlaceholder(q.placeholder);
    const label = new LabelBuilder().setLabel(util.truncate(q.label, 45)).setTextInputComponent(input);
    if (q.label.length > 45 || q.description) label.setDescription(util.truncate(q.description || q.label, 100));
    modal.addLabelComponents(label);
  }
  return interaction.showModal(modal);
}

async function onForm(interaction) {
  const guild = interaction.guild;
  if (db.get().applications[interaction.user.id]?.status === 'pending') return util.fail(interaction, 'Ta candidature est déjà en cours d\'examen.');
  const review = util.channel(guild, WL.reviewChannel);
  if (!review?.isTextBased()) return util.fail(interaction, 'Le salon de candidatures du staff est introuvable : préviens un admin.');
  const answers = {};
  for (const q of WL.questions.slice(0, 5)) answers[q.id] = interaction.fields.getTextInputValue(q.id);

  const e = util.embed({ title: '📝 Nouvelle candidature whitelist', color: util.COLORS.info })
    .setAuthor({ name: `${interaction.user.tag} (${interaction.user.id})`, iconURL: interaction.user.displayAvatarURL() })
    .setThumbnail(interaction.user.displayAvatarURL({ size: 128 }))
    .addFields(
      { name: 'Compte créé', value: util.ts(interaction.user.createdAt, 'R'), inline: true },
      { name: 'Sur le Discord depuis', value: interaction.member.joinedAt ? util.ts(interaction.member.joinedAt, 'R') : '?', inline: true },
      { name: 'Membre', value: `${interaction.user}`, inline: true },
      ...WL.questions.slice(0, 5).map((q) => ({ name: util.truncate(q.label, 256), value: util.truncate(answers[q.id] || '—', 1024) })),
    );
  const previous = db.get().applications[interaction.user.id];
  if (previous?.refusals) e.addFields({ name: '⚠️ Refus précédents', value: String(previous.refusals), inline: true });

  const msg = await review.send({ embeds: [e], components: [reviewButtons(interaction.user.id)] });
  await msg.startThread({ name: `Avis — ${util.truncate(interaction.user.username, 80)}` }).catch(() => {});
  db.get().applications[interaction.user.id] = { ...previous, status: 'pending', lastAt: Date.now(), messageId: msg.id, answers };
  db.save();
  return util.ok(interaction, 'Candidature envoyée ! Tu recevras la réponse en MP (ouvre tes MP 😉).');
}

async function onStatus(interaction) {
  const app = db.get().applications[interaction.user.id];
  const labels = { pending: '⏳ En cours d\'examen', accepted: '✅ Acceptée', refused: '⛔ Refusée' };
  if (!app) return util.reply(interaction, 'Tu n\'as encore jamais postulé.');
  let text = `Statut : **${labels[app.status] || app.status}** (${util.ts(app.lastAt, 'R')})`;
  if (app.status === 'refused' && app.reason) text += `\nRaison : ${app.reason}`;
  return util.reply(interaction, text);
}

async function decide(guild, userId, staffUser, accepted, reason) {
  const store = db.get();
  const app = store.applications[userId] || {};
  const member = await guild.members.fetch(userId).catch(() => null);
  if (accepted && member) {
    const r = util.role(guild, WL.roleKey);
    if (r) await member.roles.add(r, `Whitelist acceptée par ${staffUser.tag}`);
    for (const k of WL.removeRoleKeys || []) {
      const rr = util.role(guild, k);
      if (rr) await member.roles.remove(rr).catch(() => {});
    }
  }
  store.applications[userId] = { ...app, status: accepted ? 'accepted' : 'refused', lastAt: Date.now(), reason: reason || null, decidedBy: staffUser.id, refusals: (app.refusals || 0) + (accepted ? 0 : 1) };
  db.save();
  if (WL.dmResult && member) {
    const gmod = util.config.gmod;
    const desc = accepted
      ? `🎉 Ta candidature whitelist sur **${guild.name}** est **acceptée** ! Bienvenue en ville.${gmod.enabled ? `\n\nConnexion : \`connect ${gmod.displayAddress}\`` : ''}`
      : `Ta candidature whitelist sur **${guild.name}** est **refusée**.${reason ? `\n\n**Raison :** ${reason}` : ''}\n\nTu pourras repostuler dans ${WL.cooldownHours} h.`;
    await member.send({ embeds: [util.embed({ description: desc, color: accepted ? util.COLORS.ok : util.COLORS.error })] }).catch(() => {});
  }
  await log(guild, 'moderation', { title: accepted ? '✅ Whitelist acceptée' : '⛔ Whitelist refusée', description: `<@${userId}> par ${staffUser}${reason ? `\nRaison : ${reason}` : ''}`, color: accepted ? util.COLORS.ok : util.COLORS.error });
  return member;
}

async function closeReview(message, staffUser, accepted, reason) {
  if (!message) return;
  const e = EmbedBuilder.from(message.embeds[0])
    .setColor(accepted ? util.COLORS.ok : util.COLORS.error)
    .setTitle(accepted ? '✅ Candidature acceptée' : '⛔ Candidature refusée')
    .addFields({ name: 'Décision', value: `${staffUser}${reason ? ` — ${util.truncate(reason, 900)}` : ''}` });
  const uid = message.components[0]?.components[0]?.customId?.split(':')[2];
  await message.edit({ embeds: [e], components: [reviewButtons(uid, true)] });
}

/** La candidature est-elle toujours en attente (et est-ce bien ce message) ? Sinon : message d'erreur. */
function staleReview(userId, message) {
  const app = db.get().applications[userId];
  if (!app || app.status !== 'pending' || (message && app.messageId !== message.id)) {
    return `Candidature déjà traitée${app?.decidedBy ? ` par <@${app.decidedBy}>` : ''}.`;
  }
  return null;
}

async function onButton(interaction) {
  const [, action, userId] = interaction.customId.split(':');
  if (action === 'apply') return onApply(interaction);
  if (action === 'status') return onStatus(interaction);
  if (!util.isStaff(interaction.member)) return util.fail(interaction, 'Réservé au staff.');
  const stale = staleReview(userId, interaction.message);
  if (stale) return util.fail(interaction, stale);

  if (action === 'accept') {
    await interaction.deferUpdate();
    const member = await decide(interaction.guild, userId, interaction.user, true);
    await closeReview(interaction.message, interaction.user, true);
    if (!member) await interaction.followUp({ content: '⚠️ Le joueur a quitté le serveur, rôle non donné.', flags: 64 });
    return null;
  }
  if (action === 'refuse') {
    const modal = new ModalBuilder().setCustomId(`wl:refusal:${userId}`).setTitle('Refuser la candidature');
    modal.addLabelComponents(new LabelBuilder().setLabel('Raison (envoyée au joueur)').setTextInputComponent(
      new TextInputBuilder().setCustomId('raison').setStyle(TextInputStyle.Paragraph).setMaxLength(800).setRequired(true)));
    return interaction.showModal(modal);
  }
  return null;
}

async function onModal(interaction) {
  const [, kind, userId] = interaction.customId.split(':');
  if (kind === 'form') return onForm(interaction);
  if (kind === 'refusal') {
    if (!util.isStaff(interaction.member)) return util.fail(interaction, 'Réservé au staff.');
    const stale = staleReview(userId, interaction.message);
    if (stale) return util.fail(interaction, stale);
    const reason = interaction.fields.getTextInputValue('raison');
    await interaction.deferUpdate();
    await decide(interaction.guild, userId, interaction.user, false, reason);
    return closeReview(interaction.message, interaction.user, false, reason);
  }
  return null;
}

// --- /whitelist ------------------------------------------------------------
const data = new SlashCommandBuilder()
  .setName('whitelist').setDescription('Gérer la whitelist')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addSubcommand((s) => s.setName('ajouter').setDescription('Whitelister un joueur directement')
    .addUserOption((o) => o.setName('membre').setDescription('Joueur').setRequired(true)))
  .addSubcommand((s) => s.setName('retirer').setDescription('Retirer la whitelist d\'un joueur')
    .addUserOption((o) => o.setName('membre').setDescription('Joueur').setRequired(true))
    .addStringOption((o) => o.setName('raison').setDescription('Raison').setRequired(true)))
  .addSubcommand((s) => s.setName('infos').setDescription('Voir la candidature d\'un joueur')
    .addUserOption((o) => o.setName('membre').setDescription('Joueur').setRequired(true)))
  .addSubcommand((s) => s.setName('reset').setDescription('Supprimer le délai d\'attente d\'un joueur refusé')
    .addUserOption((o) => o.setName('membre').setDescription('Joueur').setRequired(true)));

async function execute(interaction) {
  if (!util.isStaff(interaction.member)) return util.fail(interaction, 'Réservé au staff.');
  await interaction.deferReply({ flags: 64 });
  const sub = interaction.options.getSubcommand();
  const user = interaction.options.getUser('membre');
  const store = db.get();
  if (sub === 'ajouter') {
    await decide(interaction.guild, user.id, interaction.user, true, 'Ajout manuel');
    return util.ok(interaction, `${user} est whitelisté.`);
  }
  if (sub === 'retirer') {
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    const r = util.role(interaction.guild, WL.roleKey);
    if (member && r) await member.roles.remove(r, interaction.options.getString('raison'));
    store.applications[user.id] = { ...store.applications[user.id], status: 'refused', lastAt: Date.now(), reason: interaction.options.getString('raison') };
    db.save();
    await log(interaction.guild, 'moderation', { title: '➖ Whitelist retirée', description: `${user} par ${interaction.user}\nRaison : ${interaction.options.getString('raison')}`, color: util.COLORS.warn });
    return util.ok(interaction, `Whitelist retirée à ${user}.`);
  }
  if (sub === 'reset') {
    if (store.applications[user.id]) store.applications[user.id].lastAt = 0;
    db.save();
    return util.ok(interaction, `${user} peut repostuler immédiatement.`);
  }
  const app = store.applications[user.id];
  if (!app) return util.reply(interaction, `${user} n'a jamais postulé.`);
  const e = util.embed({ title: `Candidature de ${user.username}` }).addFields(
    { name: 'Statut', value: app.status, inline: true },
    { name: 'Date', value: util.ts(app.lastAt), inline: true },
    { name: 'Refus', value: String(app.refusals || 0), inline: true },
    ...(app.reason ? [{ name: 'Raison', value: util.truncate(app.reason, 1024) }] : []),
    ...Object.entries(app.answers || {}).map(([k, v]) => ({ name: k, value: util.truncate(v, 1024) })),
  );
  return interaction.editReply({ embeds: [e] });
}

module.exports = {
  name: 'whitelist',
  commands: [{ data, execute }],
  buttons: { wl: onButton },
  modals: { wl: onModal },
  panels: [{ name: 'Whitelist', channel: WL.panelChannel, enabled: WL.enabled, build: buildPanel }],
};
