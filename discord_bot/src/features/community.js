// Communauté : rôles de notification, suggestions votées, annonces, sondages, giveaways.
const {
  SlashCommandBuilder, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, LabelBuilder, ChannelType, EmbedBuilder, AttachmentBuilder,
} = require('discord.js');
const util = require('../lib/util');
const db = require('../lib/db');
const { log } = require('../lib/logger');

const cfg = util.config;

// ===========================================================================
// Rôles de notification (menu déroulant multi-choix)
// ===========================================================================
async function buildRolesPanel() {
  const opts = cfg.selfRoles.roles;
  const e = util.embed({
    title: '🎭 Choisis tes notifications',
    description: `Sélectionne ce que tu veux suivre. Re-sélectionne pour mettre à jour, vide la sélection pour tout retirer.\n\n${opts.map((r) => `${r.emoji} **${r.label}** — ${r.description}`).join('\n')}`,
  });
  const menu = new StringSelectMenuBuilder().setCustomId('roles:pick').setPlaceholder('🔔 Mes notifications…')
    .setMinValues(0).setMaxValues(opts.length)
    .addOptions(opts.map((r) => ({ label: r.label, value: r.roleKey, emoji: r.emoji, description: util.truncate(r.description, 100) })));
  return { embeds: [e], components: [new ActionRowBuilder().addComponents(menu)] };
}

async function onRolesPick(interaction) {
  await interaction.deferReply({ flags: 64 });
  const chosen = new Set(interaction.values);
  const added = [];
  const removed = [];
  for (const opt of cfg.selfRoles.roles) {
    const r = util.role(interaction.guild, opt.roleKey);
    if (!r) continue;
    const has = interaction.member.roles.cache.has(r.id);
    if (chosen.has(opt.roleKey) && !has) { await interaction.member.roles.add(r); added.push(`${r}`); }
    if (!chosen.has(opt.roleKey) && has) { await interaction.member.roles.remove(r); removed.push(`${r}`); }
  }
  setTimeout(async () => interaction.message.edit(await buildRolesPanel()).catch(() => {}), 1000);
  const lines = [];
  if (added.length) lines.push(`➕ ${added.join(' ')}`);
  if (removed.length) lines.push(`➖ ${removed.join(' ')}`);
  return util.ok(interaction, lines.length ? `Notifications mises à jour :\n${lines.join('\n')}` : 'Rien n\'a changé.');
}

/** Le membre peut-il lui-même écrire dans ce salon ? (évite de faire parler le bot là où il n'a pas accès) */
function canPostIn(member, ch) {
  return ch?.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]);
}

// ===========================================================================
// Suggestions
// ===========================================================================
function suggestionComponents(s, disabled = false) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('sugg:up').setEmoji('👍').setLabel(String(s.up.length)).setStyle(ButtonStyle.Success).setDisabled(disabled),
    new ButtonBuilder().setCustomId('sugg:down').setEmoji('👎').setLabel(String(s.down.length)).setStyle(ButtonStyle.Danger).setDisabled(disabled),
    new ButtonBuilder().setCustomId('sugg:accept').setEmoji('✅').setLabel('Valider').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
    new ButtonBuilder().setCustomId('sugg:refuse').setEmoji('⛔').setLabel('Refuser').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
  )];
}

const suggestionCmd = new SlashCommandBuilder().setName('suggestion').setDescription('Proposer une idée pour le serveur')
  .addStringOption((o) => o.setName('idee').setDescription('Ton idée, détaillée').setRequired(true).setMinLength(15).setMaxLength(1500));

async function execSuggestion(i) {
  const ch = util.channel(i.guild, cfg.suggestions.channel);
  if (!ch?.isTextBased()) return util.fail(i, 'Salon des suggestions introuvable.');
  const store = db.get();
  const num = ++store.suggestionSeq;
  const s = { num, authorId: i.user.id, up: [], down: [], status: 'open' };
  const e = util.embed({ title: `💡 Suggestion #${num}`, description: i.options.getString('idee'), color: util.COLORS.info })
    .setAuthor({ name: i.member.displayName, iconURL: i.user.displayAvatarURL() });
  const msg = await ch.send({ embeds: [e], components: suggestionComponents(s) });
  if (cfg.suggestions.createThread) await msg.startThread({ name: `Débat — suggestion #${num}` }).catch(() => {});
  store.suggestions[msg.id] = s;
  db.save();
  return util.ok(i, `Suggestion envoyée dans ${ch} !`);
}

async function onSuggestionButton(i) {
  const action = i.customId.split(':')[1];
  const s = db.get().suggestions[i.message.id];
  if (!s) return util.fail(i, 'Suggestion introuvable.');
  if (action === 'up' || action === 'down') {
    if (s.status !== 'open') return util.fail(i, 'Les votes sont clos.');
    const [mine, other] = action === 'up' ? [s.up, s.down] : [s.down, s.up];
    const oi = other.indexOf(i.user.id);
    if (oi !== -1) other.splice(oi, 1);
    const mi = mine.indexOf(i.user.id);
    if (mi !== -1) mine.splice(mi, 1); else mine.push(i.user.id);
    db.save();
    return i.update({ components: suggestionComponents(s) });
  }
  if (!util.isStaff(i.member)) return util.fail(i, 'Réservé au staff.');
  const modal = new ModalBuilder().setCustomId(`sugg:${action}`).setTitle(action === 'accept' ? 'Valider la suggestion' : 'Refuser la suggestion');
  modal.addLabelComponents(new LabelBuilder().setLabel('Commentaire du staff').setTextInputComponent(
    new TextInputBuilder().setCustomId('note').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(800)));
  return i.showModal(modal);
}

async function onSuggestionModal(i) {
  const action = i.customId.split(':')[1];
  const s = db.get().suggestions[i.message.id];
  if (!s || !util.isStaff(i.member)) return util.fail(i, 'Action impossible.');
  s.status = action === 'accept' ? 'accepted' : 'refused';
  db.save();
  const note = i.fields.getTextInputValue('note');
  const e = EmbedBuilder.from(i.message.embeds[0])
    .setColor(action === 'accept' ? util.COLORS.ok : util.COLORS.error)
    .addFields({ name: action === 'accept' ? '✅ Validée' : '⛔ Refusée', value: `Par ${i.user}${note ? ` — ${util.truncate(note, 900)}` : ''}\nVotes : 👍 ${s.up.length} / 👎 ${s.down.length}` });
  await i.update({ embeds: [e], components: suggestionComponents(s, true) });
  const author = await i.client.users.fetch(s.authorId).catch(() => null);
  await author?.send({ embeds: [util.embed({ description: `Ta suggestion #${s.num} sur **${i.guild.name}** a été **${action === 'accept' ? 'validée ✅' : 'refusée ⛔'}**.${note ? `\n> ${note}` : ''}` })] }).catch(() => {});
  return null;
}

// ===========================================================================
// Annonces & sondages
// ===========================================================================
const annonceCmd = new SlashCommandBuilder().setName('annonce').setDescription('Publier une annonce mise en forme')
  .setDefaultMemberPermissions(PermissionFlagsBits.MentionEveryone)
  .addChannelOption((o) => o.setName('salon').setDescription('Où publier').setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
  .addStringOption((o) => o.setName('mention').setDescription('Qui mentionner').addChoices(
    { name: 'Personne', value: 'none' }, { name: '@everyone', value: 'everyone' }, { name: '@here', value: 'here' },
    ...Object.keys(cfg.announcements.pingRoles).map((k) => ({ name: `Rôle de notification : ${k}`, value: `role:${cfg.announcements.pingRoles[k]}` })),
  ))
  .addAttachmentOption((o) => o.setName('image').setDescription('Image à afficher'))
  .addStringOption((o) => o.setName('couleur').setDescription('Couleur hexadécimale, ex : #FF0000'));

// Les options de /annonce attendent ici que le formulaire soit rempli (un customId ne fait que 100 caractères).
const pendingAnnonces = new Map();

async function execAnnonce(i) {
  if (!canPostIn(i.member, i.options.getChannel('salon'))) return util.fail(i, 'Tu n\'as pas le droit d\'écrire dans ce salon.');
  const token = Math.random().toString(36).slice(2, 10);
  pendingAnnonces.set(token, {
    channelId: i.options.getChannel('salon').id,
    mention: i.options.getString('mention') || 'none',
    color: i.options.getString('couleur') || '',
    image: i.options.getAttachment('image')?.url || '',
  });
  setTimeout(() => pendingAnnonces.delete(token), 15 * 60000);
  const modal = new ModalBuilder().setCustomId(`annonce:${token}`).setTitle('Nouvelle annonce');
  modal.addLabelComponents(
    new LabelBuilder().setLabel('Titre').setTextInputComponent(new TextInputBuilder().setCustomId('titre').setStyle(TextInputStyle.Short).setMaxLength(256).setRequired(false)),
    new LabelBuilder().setLabel('Contenu').setDescription('Markdown Discord accepté : **gras**, *italique*, listes…').setTextInputComponent(
      new TextInputBuilder().setCustomId('contenu').setStyle(TextInputStyle.Paragraph).setMaxLength(4000).setRequired(true)),
  );
  return i.showModal(modal);
}

async function onAnnonceModal(i) {
  const opts = pendingAnnonces.get(i.customId.split(':')[1]);
  if (!opts) return util.fail(i, 'Formulaire expiré, relance /annonce.');
  const { channelId, mention, color, image } = opts;
  await i.deferReply({ flags: 64 });
  const ch = i.guild.channels.cache.get(channelId);
  const e = util.embed({ title: i.fields.getTextInputValue('titre') || null, description: i.fields.getTextInputValue('contenu'), color: /^#?[0-9a-f]{6}$/i.test(color) ? color : undefined })
    .setAuthor({ name: i.member.displayName, iconURL: i.user.displayAvatarURL() });
  // Les liens de pièces jointes Discord expirent : on ré-envoie l'image avec le message pour qu'elle reste visible.
  const files = [];
  if (image) {
    try {
      const buf = Buffer.from(await (await fetch(image)).arrayBuffer());
      const ext = (image.split('?')[0].match(/\.(png|jpe?g|gif|webp)$/i) || [, 'png'])[1];
      files.push(new AttachmentBuilder(buf, { name: `annonce.${ext}` }));
      e.setImage(`attachment://annonce.${ext}`);
    } catch { e.setImage(image); }
  }
  let content = '';
  const allowed = { parse: [] };
  if (mention === 'everyone') { content = '@everyone'; allowed.parse = ['everyone']; }
  if (mention === 'here') { content = '@here'; allowed.parse = ['everyone']; }
  if (mention.startsWith('role:')) {
    const r = util.role(i.guild, mention.slice(5));
    if (r) { content = `${r}`; allowed.roles = [r.id]; }
  }
  const msg = await ch.send({ content: content || undefined, embeds: [e], files, allowedMentions: allowed });
  if (ch.type === ChannelType.GuildAnnouncement) await msg.crosspost().catch(() => {});
  return util.ok(i, `Annonce publiée dans ${ch}.`);
}

const sondageCmd = new SlashCommandBuilder().setName('sondage').setDescription('Créer un sondage')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addStringOption((o) => o.setName('question').setDescription('La question').setRequired(true).setMaxLength(300))
  .addStringOption((o) => o.setName('choix').setDescription('Choix séparés par | (vide = Oui/Non). Ex : Rouge | Vert | Bleu').setMaxLength(500))
  .addStringOption((o) => o.setName('duree').setDescription('Durée (1h à 32j), ex : 1j').setMaxLength(10))
  .addBooleanOption((o) => o.setName('multiple').setDescription('Plusieurs réponses possibles'))
  .addChannelOption((o) => o.setName('salon').setDescription('Salon (défaut : salon sondages)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement));

async function execSondage(i) {
  const ch = i.options.getChannel('salon') || util.channel(i.guild, 'sondages') || i.channel;
  if (!canPostIn(i.member, ch)) return util.fail(i, `Tu n'as pas le droit d'écrire dans ${ch}.`);
  const answers = (i.options.getString('choix') || 'Oui|Non').split('|').map((s) => s.trim()).filter(Boolean).slice(0, 10);
  if (answers.length < 2) return util.fail(i, 'Il faut au moins 2 choix.');
  const ms = util.parseDuration(i.options.getString('duree') || '1j');
  const hours = Math.min(Math.max(Math.round((ms || 864e5) / 36e5), 1), 768);
  // Sondage natif Discord : résultats en direct, un vote par personne, fermeture automatique.
  await ch.send({
    poll: { question: { text: i.options.getString('question') }, answers: answers.map((a) => ({ text: util.truncate(a, 55) })), duration: hours, allowMultiselect: !!i.options.getBoolean('multiple') },
  });
  return util.ok(i, `Sondage publié dans ${ch} (${hours} h).`);
}

const direCmd = new SlashCommandBuilder().setName('dire').setDescription('Faire parler le bot')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addStringOption((o) => o.setName('message').setDescription('Texte (\\n pour un retour à la ligne)').setRequired(true).setMaxLength(2000))
  .addChannelOption((o) => o.setName('salon').setDescription('Salon').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement));

async function execDire(i) {
  const ch = i.options.getChannel('salon') || i.channel;
  if (!canPostIn(i.member, ch)) return util.fail(i, `Tu n'as pas le droit d'écrire dans ${ch}.`);
  await ch.send({ content: i.options.getString('message').replace(/\\n/g, '\n'), allowedMentions: { parse: [] } });
  await log(i.guild, 'server', { description: `🗣️ ${i.user} a utilisé /dire dans ${ch}`, color: util.COLORS.info });
  return util.ok(i, 'Envoyé.');
}

// ===========================================================================
// Giveaways
// ===========================================================================
function gwEmbed(g) {
  const ended = g.ended;
  const e = util.embed({
    title: `🎁 ${g.prize}`,
    description: ended
      ? `Terminé ${util.ts(g.endsAt, 'R')}\n\n${g.winnerIds?.length ? `🏆 Gagnant(s) : ${g.winnerIds.map((id) => `<@${id}>`).join(', ')}` : 'Pas assez de participants 😢'}`
      : `Clique sur 🎉 pour participer !\n\nFin : ${util.ts(g.endsAt, 'R')} (${util.ts(g.endsAt, 'f')})\nGagnant(s) : **${g.winners}**\nOrganisé par <@${g.hostId}>${g.requiredRoleId ? `\nRéservé à : <@&${g.requiredRoleId}>` : ''}`,
    color: ended ? '#6C757D' : '#F72585',
  });
  return e.setFooter({ text: `${g.entrants.length} participant(s)` });
}

function gwRow(g) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('gw:join').setEmoji('🎉').setLabel(`Participer (${g.entrants.length})`).setStyle(ButtonStyle.Primary).setDisabled(!!g.ended),
  )];
}

function draw(entrants, n, exclude = []) {
  const pool = entrants.filter((id) => !exclude.includes(id));
  for (let k = pool.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [pool[k], pool[j]] = [pool[j], pool[k]]; }
  return pool.slice(0, n);
}

async function endGiveaway(client, messageId) {
  const g = db.get().giveaways[messageId];
  if (!g || g.ended) return;
  g.ended = true;
  g.winnerIds = draw(g.entrants, g.winners);
  db.save();
  const ch = await client.channels.fetch(g.channelId).catch(() => null);
  const msg = await ch?.messages.fetch(messageId).catch(() => null);
  if (!msg) return;
  await msg.edit({ embeds: [gwEmbed(g)], components: gwRow(g) });
  await msg.reply({ content: g.winnerIds.length ? `🎉 Félicitations ${g.winnerIds.map((id) => `<@${id}>`).join(', ')} ! Vous gagnez **${g.prize}**. Ouvrez un ticket pour réclamer votre lot.` : 'Personne n\'a participé…', allowedMentions: { users: g.winnerIds } });
}

const giveawayCmd = new SlashCommandBuilder().setName('giveaway').setDescription('Concours')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((s) => s.setName('lancer').setDescription('Lancer un giveaway')
    .addStringOption((o) => o.setName('lot').setDescription('Ce qu\'on gagne').setRequired(true).setMaxLength(200))
    .addStringOption((o) => o.setName('duree').setDescription('Ex : 1h, 2j').setRequired(true))
    .addIntegerOption((o) => o.setName('gagnants').setDescription('Nombre de gagnants').setMinValue(1).setMaxValue(20))
    .addRoleOption((o) => o.setName('role_requis').setDescription('Rôle nécessaire pour participer'))
    .addChannelOption((o) => o.setName('salon').setDescription('Salon').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
  .addSubcommand((s) => s.setName('terminer').setDescription('Terminer maintenant').addStringOption((o) => o.setName('message_id').setDescription('ID du message du giveaway').setRequired(true)))
  .addSubcommand((s) => s.setName('reroll').setDescription('Retirer un nouveau gagnant').addStringOption((o) => o.setName('message_id').setDescription('ID du message du giveaway').setRequired(true)));

async function execGiveaway(i) {
  const sub = i.options.getSubcommand();
  const store = db.get();
  if (sub === 'lancer') {
    const ms = util.parseDuration(i.options.getString('duree'));
    if (!ms || ms < 60000) return util.fail(i, 'Durée invalide (minimum 1 minute). Ex : `30m`, `2h`, `3j`.');
    const ch = i.options.getChannel('salon') || util.channel(i.guild, cfg.giveaways.channel) || i.channel;
    if (!canPostIn(i.member, ch)) return util.fail(i, `Tu n'as pas le droit d'écrire dans ${ch}.`);
    const g = { channelId: ch.id, prize: i.options.getString('lot'), winners: i.options.getInteger('gagnants') || 1, endsAt: Date.now() + ms, hostId: i.user.id, entrants: [], ended: false, requiredRoleId: i.options.getRole('role_requis')?.id || null };
    const ping = util.role(i.guild, cfg.giveaways.pingRoleKey);
    const msg = await ch.send({ content: ping ? `${ping}` : undefined, embeds: [gwEmbed(g)], components: gwRow(g), allowedMentions: { roles: ping ? [ping.id] : [] } });
    store.giveaways[msg.id] = g;
    db.save();
    return util.ok(i, `Giveaway lancé dans ${ch} ! ID : \`${msg.id}\``);
  }
  const id = i.options.getString('message_id');
  const g = store.giveaways[id];
  if (!g) return util.fail(i, 'Giveaway introuvable.');
  if (sub === 'terminer') { await endGiveaway(i.client, id); return util.ok(i, 'Giveaway terminé.'); }
  if (!g.ended) return util.fail(i, 'Ce giveaway n\'est pas terminé.');
  const winner = draw(g.entrants, 1, g.winnerIds);
  if (!winner.length) return util.fail(i, 'Plus personne à tirer au sort.');
  g.winnerIds.push(winner[0]);
  db.save();
  const ch = await i.client.channels.fetch(g.channelId);
  await ch.send({ content: `🔁 Nouveau tirage pour **${g.prize}** : <@${winner[0]}> 🎉`, allowedMentions: { users: winner } });
  return util.ok(i, 'Nouveau gagnant tiré.');
}

async function onGiveawayButton(i) {
  const g = db.get().giveaways[i.message.id];
  if (!g || g.ended) return util.fail(i, 'Ce giveaway est terminé.');
  if (g.requiredRoleId && !i.member.roles.cache.has(g.requiredRoleId)) return util.fail(i, `Il faut le rôle <@&${g.requiredRoleId}> pour participer.`);
  const idx = g.entrants.indexOf(i.user.id);
  if (idx === -1) g.entrants.push(i.user.id); else g.entrants.splice(idx, 1);
  db.save();
  await i.update({ embeds: [gwEmbed(g)], components: gwRow(g) });
  return i.followUp({ content: idx === -1 ? '🎉 Participation enregistrée, bonne chance !' : '👋 Participation retirée.', flags: 64 });
}

function giveawayLoop(client) {
  setInterval(() => {
    for (const [id, g] of Object.entries(db.get().giveaways)) {
      if (!g.ended && g.endsAt <= Date.now()) endGiveaway(client, id).catch((e) => console.error('[giveaway]', e));
      // Nettoyage des vieux giveaways (30 jours après la fin)
      if (g.ended && Date.now() - g.endsAt > 30 * 864e5) { delete db.get().giveaways[id]; db.save(); }
    }
  }, 15000);
}

module.exports = {
  name: 'community',
  commands: [
    { data: suggestionCmd, execute: execSuggestion },
    { data: annonceCmd, execute: execAnnonce },
    { data: sondageCmd, execute: execSondage },
    { data: direCmd, execute: execDire },
    { data: giveawayCmd, execute: execGiveaway },
  ],
  buttons: { sugg: onSuggestionButton, gw: onGiveawayButton },
  selects: { roles: onRolesPick },
  modals: { sugg: onSuggestionModal, annonce: onAnnonceModal },
  panels: [{ name: 'Rôles', channel: cfg.selfRoles.channel, build: buildRolesPanel }],
  init: giveawayLoop,
};
