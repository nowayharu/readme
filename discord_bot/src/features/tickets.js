// Tickets : menu de choix → formulaire → salon privé → prise en charge → fermeture + transcript HTML.
const {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder,
  TextInputBuilder, TextInputStyle, LabelBuilder, ChannelType, PermissionFlagsBits, AttachmentBuilder, OverwriteType,
} = require('discord.js');
const util = require('../lib/util');
const db = require('../lib/db');
const { log } = require('../lib/logger');

const T = util.config.tickets;
const typeOf = (id) => T.types.find((t) => t.id === id);

async function buildPanel() {
  const e = util.embed({
    title: '🎫 Support',
    description: `Besoin d'aide ? Choisis le type de ticket dans le menu ci-dessous.\nUn membre du staff te répondra dès que possible.\n\n${T.types.map((t) => `${t.emoji} **${t.label}** — ${t.description}`).join('\n')}\n\n*Tout abus de tickets sera sanctionné.*`,
  });
  const menu = new StringSelectMenuBuilder()
    .setCustomId('ticket:open')
    .setPlaceholder('📩 Ouvrir un ticket…')
    .addOptions(T.types.map((t) => ({ label: t.label, value: t.id, description: util.truncate(t.description, 100), emoji: t.emoji })));
  return { embeds: [e], components: [new ActionRowBuilder().addComponents(menu)] };
}

function openTicketsOf(userId) {
  return Object.entries(db.get().tickets).filter(([, t]) => t.ownerId === userId);
}

// --- Ouverture -------------------------------------------------------------
async function onSelect(interaction) {
  const type = typeOf(interaction.values[0]);
  // Remet le menu à zéro (après la réponse : un formulaire doit être la PREMIÈRE réponse, sous 3 s).
  setTimeout(async () => interaction.message.edit(await buildPanel()).catch(() => {}), 1000);
  if (!type) return util.fail(interaction, 'Type de ticket inconnu.');
  const open = openTicketsOf(interaction.user.id).filter(([id]) => interaction.guild.channels.cache.has(id));
  if (open.length >= T.maxOpenPerUser) {
    return util.fail(interaction, `Tu as déjà ${open.length} ticket(s) ouvert(s) : ${open.map(([id]) => `<#${id}>`).join(', ')}`);
  }
  const modal = new ModalBuilder().setCustomId(`ticket:modal:${type.id}`).setTitle(util.truncate(`${type.emoji} ${type.label}`, 45));
  modal.addLabelComponents(
    new LabelBuilder().setLabel('Explique ta demande').setDescription('Sois précis : contexte, heure, joueurs concernés, preuves…')
      .setTextInputComponent(new TextInputBuilder().setCustomId('raison').setStyle(TextInputStyle.Paragraph).setMinLength(10).setMaxLength(1000).setRequired(true)),
  );
  if (['plainte', 'contestation', 'remboursement'].includes(type.id)) {
    modal.addLabelComponents(
      new LabelBuilder().setLabel('Pseudo(s) en jeu / SteamID concernés').setTextInputComponent(
        new TextInputBuilder().setCustomId('cible').setStyle(TextInputStyle.Short).setMaxLength(200).setRequired(false)),
    );
  }
  return interaction.showModal(modal);
}

async function onModal(interaction) {
  const [, , typeId] = interaction.customId.split(':');
  const type = typeOf(typeId);
  if (!type) return util.fail(interaction, 'Type de ticket inconnu.');
  await interaction.deferReply({ flags: 64 });
  const guild = interaction.guild;
  const category = util.channel(guild, T.categoryKey);
  const store = db.get();
  const num = ++store.ticketSeq;
  const staffRoles = (type.roleKeys || []).map((k) => util.role(guild, k)).filter(Boolean);

  const overwrites = [
    { id: guild.roles.everyone.id, type: OverwriteType.Role, deny: [PermissionFlagsBits.ViewChannel] },
    { id: interaction.user.id, type: OverwriteType.Member, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks] },
    { id: guild.members.me.id, type: OverwriteType.Member, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles] },
    ...staffRoles.map((r) => ({ id: r.id, type: OverwriteType.Role, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ManageMessages] })),
  ];

  let ch;
  try {
    ch = await guild.channels.create({
      name: `${type.emoji}・${type.id}-${String(num).padStart(4, '0')}`,
      type: ChannelType.GuildText,
      parent: category?.type === ChannelType.GuildCategory ? category.id : null,
      topic: `Ticket ${type.label} de ${interaction.user.tag} (${interaction.user.id})`,
      permissionOverwrites: overwrites,
      reason: `Ticket ouvert par ${interaction.user.tag}`,
    });
  } catch (err) {
    return util.fail(interaction, `Impossible de créer le ticket : ${err.message}`);
  }

  store.tickets[ch.id] = { id: num, ownerId: interaction.user.id, type: type.id, openedAt: Date.now(), claimedBy: null };
  db.save();

  const raison = interaction.fields.getTextInputValue('raison');
  let cible = null;
  try { cible = interaction.fields.getTextInputValue('cible'); } catch { /* champ absent pour ce type */ }

  const e = util.embed({ title: `${type.emoji} Ticket #${num} — ${type.label}`, description: `Merci ${interaction.user}, le staff va te répondre ici.\nAjoute tes **preuves** (captures, vidéos) directement dans ce salon.` })
    .addFields({ name: 'Demande', value: util.truncate(raison, 1024) });
  if (cible) e.addFields({ name: 'Joueur(s) concerné(s)', value: util.truncate(cible, 1024) });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticket:claim').setLabel('Prendre en charge').setEmoji('🙋').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('ticket:close').setLabel('Fermer').setEmoji('🔒').setStyle(ButtonStyle.Danger),
  );
  const pings = [`${interaction.user}`, ...(T.pingStaffOnOpen ? staffRoles.map((r) => `${r}`) : [])].join(' ');
  const msg = await ch.send({ content: pings, embeds: [e], components: [row], allowedMentions: { users: [interaction.user.id], roles: staffRoles.map((r) => r.id) } });
  await msg.pin().catch(() => {});

  await log(guild, 'tickets', { title: '📩 Ticket ouvert', description: `${ch} — ${type.emoji} ${type.label}\nPar ${interaction.user} (${interaction.user.id})`, color: util.COLORS.info });
  return util.ok(interaction, `Ton ticket est ouvert : ${ch}`);
}

// --- Prise en charge / fermeture -------------------------------------------
async function onButton(interaction) {
  const action = interaction.customId.split(':')[1];
  const ticket = db.get().tickets[interaction.channelId];
  if (!ticket) return util.fail(interaction, 'Ce salon n\'est pas (ou plus) un ticket.');

  if (action === 'claim') {
    if (!util.isStaff(interaction.member)) return util.fail(interaction, 'Réservé au staff.');
    if (ticket.claimedBy) return util.fail(interaction, `Déjà pris en charge par <@${ticket.claimedBy}>.`);
    ticket.claimedBy = interaction.user.id;
    db.save();
    const row = ActionRowBuilder.from(interaction.message.components[0]);
    row.components[0].setDisabled(true).setLabel(`Pris par ${util.truncate(interaction.member.displayName, 60)}`);
    await interaction.update({ components: [row] });
    return interaction.channel.send({ embeds: [util.embed({ description: `🙋 ${interaction.user} prend en charge ce ticket.`, color: util.COLORS.info })] });
  }

  if (action === 'close') {
    if (!util.isStaff(interaction.member) && interaction.user.id !== ticket.ownerId) return util.fail(interaction, 'Tu ne peux pas fermer ce ticket.');
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ticket:confirm').setLabel('Confirmer la fermeture').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('ticket:keep').setLabel('Annuler').setStyle(ButtonStyle.Secondary),
    );
    return interaction.reply({ embeds: [util.embed({ description: '🔒 Fermer ce ticket ? Un transcript sera sauvegardé.' })], components: [row] });
  }

  if (action === 'keep') {
    if (!util.isStaff(interaction.member) && interaction.user.id !== ticket.ownerId) return util.fail(interaction, 'Tu ne peux pas faire ça.');
    await interaction.deferUpdate();
    return interaction.message.delete().catch(() => {});
  }

  if (action === 'confirm') {
    if (!util.isStaff(interaction.member) && interaction.user.id !== ticket.ownerId) return util.fail(interaction, 'Tu ne peux pas fermer ce ticket.');
    await interaction.update({ embeds: [util.embed({ description: '🔒 Fermeture dans 5 secondes…' })], components: [] });
    return closeTicket(interaction.channel, interaction.user, null);
  }
  return null;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function transcript(channel) {
  const all = [];
  let before;
  for (let i = 0; i < 10; i++) { // jusqu'à 1000 messages
    const batch = await channel.messages.fetch({ limit: 100, before });
    if (!batch.size) break;
    all.push(...batch.values());
    before = batch.last().id;
  }
  all.reverse();
  const rows = all.map((m) => {
    const embeds = m.embeds.map((e) => `<div class="embed">${e.title ? `<b>${escapeHtml(e.title)}</b><br>` : ''}${escapeHtml(e.description || '').replace(/\n/g, '<br>')}${(e.fields || []).map((f) => `<br><b>${escapeHtml(f.name)}</b><br>${escapeHtml(f.value).replace(/\n/g, '<br>')}`).join('')}</div>`).join('');
    const files = [...m.attachments.values()].map((a) => (a.contentType?.startsWith('image/') ? `<a href="${escapeHtml(a.url)}"><img src="${escapeHtml(a.url)}"></a>` : `<a href="${escapeHtml(a.url)}">📎 ${escapeHtml(a.name)}</a>`)).join('<br>');
    return `<div class="msg"><img class="av" src="${escapeHtml(m.author.displayAvatarURL({ size: 64 }))}"><div><span class="name">${escapeHtml(m.member?.displayName || m.author.username)}</span>${m.author.bot ? ' <span class="bot">BOT</span>' : ''} <span class="time">${m.createdAt.toLocaleString('fr-FR')}</span><div>${escapeHtml(m.content).replace(/\n/g, '<br>')}</div>${embeds}${files}</div></div>`;
  }).join('\n');
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${escapeHtml(channel.name)}</title><style>
body{background:#313338;color:#dbdee1;font-family:system-ui,sans-serif;margin:0;padding:24px}h1{font-size:18px;color:#fff}
.msg{display:flex;gap:12px;padding:8px 0;border-bottom:1px solid #3f4147}.av{width:40px;height:40px;border-radius:50%}
.name{color:#fff;font-weight:600}.time{color:#949ba4;font-size:12px}.bot{background:#5865f2;color:#fff;font-size:10px;padding:1px 4px;border-radius:3px}
.embed{border-left:4px solid ${util.config.color};background:#2b2d31;padding:8px 12px;margin-top:6px;border-radius:4px}img{max-width:400px;border-radius:4px;margin-top:6px}a{color:#00a8fc}
</style></head><body><h1>#${escapeHtml(channel.name)} — ${all.length} messages</h1>${rows}</body></html>`;
  return { html, count: all.length, participants: [...new Set(all.filter((m) => !m.author.bot).map((m) => m.author.id))] };
}

async function closeTicket(channel, closer, reason) {
  const store = db.get();
  const ticket = store.tickets[channel.id];
  if (!ticket) return;
  const type = typeOf(ticket.type);
  const { html, count, participants } = await transcript(channel);
  const file = () => new AttachmentBuilder(Buffer.from(html), { name: `ticket-${ticket.id}.html` });
  const e = util.embed({ title: `🔒 Ticket #${ticket.id} fermé`, color: '#6C757D' }).addFields(
    { name: 'Type', value: `${type?.emoji || ''} ${type?.label || ticket.type}`, inline: true },
    { name: 'Ouvert par', value: `<@${ticket.ownerId}>`, inline: true },
    { name: 'Fermé par', value: `${closer}`, inline: true },
    { name: 'Pris en charge', value: ticket.claimedBy ? `<@${ticket.claimedBy}>` : '—', inline: true },
    { name: 'Durée', value: util.formatDuration(Date.now() - ticket.openedAt), inline: true },
    { name: 'Messages', value: `${count} (${participants.length} participant(s))`, inline: true },
  );
  if (reason) e.addFields({ name: 'Raison', value: util.truncate(reason, 1024) });
  await log(channel.guild, 'tickets', e, { files: [file()] });
  const owner = await channel.client.users.fetch(ticket.ownerId).catch(() => null);
  await owner?.send({ embeds: [e.setDescription(`Ton ticket sur **${channel.guild.name}** a été fermé. Le transcript est joint.`)], files: [file()] }).catch(() => {});
  delete store.tickets[channel.id];
  db.save();
  setTimeout(() => channel.delete(`Ticket fermé par ${closer.tag || closer.username}`).catch(() => {}), 5000);
}

// --- /ticket ---------------------------------------------------------------
const data = new SlashCommandBuilder()
  .setName('ticket').setDescription('Gérer le ticket actuel')
  .addSubcommand((s) => s.setName('ajouter').setDescription('Ajouter quelqu\'un au ticket').addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true)))
  .addSubcommand((s) => s.setName('retirer').setDescription('Retirer quelqu\'un du ticket').addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true)))
  .addSubcommand((s) => s.setName('renommer').setDescription('Renommer le ticket').addStringOption((o) => o.setName('nom').setDescription('Nouveau nom').setRequired(true).setMaxLength(90)))
  .addSubcommand((s) => s.setName('fermer').setDescription('Fermer le ticket').addStringOption((o) => o.setName('raison').setDescription('Raison').setMaxLength(500)));

async function execute(interaction) {
  const ticket = db.get().tickets[interaction.channelId];
  if (!ticket) return util.fail(interaction, 'Cette commande s\'utilise dans un ticket.');
  const sub = interaction.options.getSubcommand();
  const staff = util.isStaff(interaction.member);
  if (sub !== 'fermer' && !staff) return util.fail(interaction, 'Réservé au staff.');
  if (sub === 'fermer' && !staff && interaction.user.id !== ticket.ownerId) return util.fail(interaction, 'Tu ne peux pas fermer ce ticket.');

  if (sub === 'ajouter') {
    const user = interaction.options.getUser('membre');
    await interaction.channel.permissionOverwrites.edit(user.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true });
    return interaction.reply({ embeds: [util.embed({ description: `➕ ${user} a été ajouté au ticket.`, color: util.COLORS.ok })] });
  }
  if (sub === 'retirer') {
    const user = interaction.options.getUser('membre');
    if (user.id === ticket.ownerId) return util.fail(interaction, 'On ne retire pas l\'auteur du ticket.');
    await interaction.channel.permissionOverwrites.delete(user.id);
    return interaction.reply({ embeds: [util.embed({ description: `➖ ${user} a été retiré du ticket.`, color: util.COLORS.warn })] });
  }
  if (sub === 'renommer') {
    // Discord limite à 2 renommages / 10 min : on répond tout de suite, le renommage peut attendre.
    await util.ok(interaction, 'Renommage demandé (Discord limite à 2 renommages par 10 min, ça peut prendre un moment).');
    return interaction.channel.setName(interaction.options.getString('nom')).catch(() => {});
  }
  await interaction.reply({ embeds: [util.embed({ description: '🔒 Fermeture dans 5 secondes…' })] });
  return closeTicket(interaction.channel, interaction.user, interaction.options.getString('raison'));
}

// Ticket supprimé à la main : on nettoie la base.
function onChannelDelete(client, channel) {
  const store = db.get();
  if (store.tickets[channel.id]) { delete store.tickets[channel.id]; db.save(); }
}

module.exports = {
  name: 'tickets',
  commands: [{ data, execute }],
  buttons: { ticket: onButton },
  selects: { ticket: onSelect },
  modals: { ticket: onModal },
  events: { channelDelete: onChannelDelete },
  panels: [{ name: 'Tickets', channel: T.panelChannel, enabled: T.enabled, build: buildPanel }],
};
