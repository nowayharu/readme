// Accueil : règlement + bouton de validation, messages d'arrivée/départ, MP de bienvenue.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const util = require('../lib/util');

const { config } = util;
const V = config.verification;
const W = config.welcome;

function vars(member) {
  return {
    user: `${member}`,
    username: member.user.username,
    server: member.guild.name,
    count: member.guild.memberCount,
    rules: `${util.channel(member.guild, V.channel) || '#règlement'}`,
  };
}

async function buildRules(guild) {
  const e = util.embed({
    title: `📜 Règlement de ${config.serverName}`,
    description: `${V.rules.join('\n\n')}\n\n*Le non-respect du règlement entraîne des sanctions allant de l'avertissement au bannissement définitif.*`,
  });
  if (config.bannerUrl) e.setImage(config.bannerUrl);
  if (config.logoUrl) e.setThumbnail(config.logoUrl);
  const components = V.enabled ? [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('verify').setLabel('J\'ai lu et j\'accepte le règlement').setEmoji('✅').setStyle(ButtonStyle.Success),
  )] : [];
  return { embeds: [e], components };
}

async function onVerify(interaction) {
  const r = util.role(interaction.guild, V.roleKey);
  if (!r) return util.fail(interaction, 'Le rôle de vérification n\'existe pas encore : préviens le staff.');
  if (interaction.member.roles.cache.has(r.id)) return util.ok(interaction, 'Tu as déjà accès au serveur 😉');
  const ageDays = (Date.now() - interaction.user.createdTimestamp) / 864e5;
  if (ageDays < (V.minAccountAgeDays || 0)) {
    return util.fail(interaction, `Ton compte Discord est trop récent (moins de ${V.minAccountAgeDays} jours). Ouvre un ticket ou reviens plus tard.`);
  }
  await interaction.member.roles.add(r, 'Règlement accepté');
  const wl = util.channel(interaction.guild, config.whitelist.panelChannel);
  return util.ok(interaction, `Bienvenue en ville ! Tu as maintenant accès au serveur.${config.whitelist.enabled && wl ? `\nProchaine étape pour jouer : ${wl}` : ''}`);
}

async function onJoin(client, member) {
  if (member.user.bot) {
    const bots = util.role(member.guild, 'bots');
    if (bots) await member.roles.add(bots).catch(() => {});
    return;
  }
  // Sans vérification : on donne directement le rôle membre.
  if (!V.enabled) {
    const r = util.role(member.guild, V.roleKey);
    if (r) await member.roles.add(r, 'Arrivée (vérification désactivée)').catch(() => {});
  }
  if (!W.enabled) return;
  const ch = util.channel(member.guild, W.channel);
  if (ch?.isTextBased()) {
    const e = util.embed({ description: util.fill(W.message, vars(member)) })
      .setAuthor({ name: `${member.user.username} vient d'arriver`, iconURL: member.user.displayAvatarURL() })
      .setThumbnail(member.user.displayAvatarURL({ size: 256 }));
    await ch.send({ content: `${member}`, embeds: [e], allowedMentions: { users: [member.id] } }).catch(() => {});
  }
  if (W.dmMessage) await member.send({ embeds: [util.embed({ description: util.fill(W.dmMessage, vars(member)) })] }).catch(() => {});
}

async function onLeave(client, member) {
  if (!W.enabled || !W.leaveMessage || member.user?.bot) return;
  const ch = util.channel(member.guild, W.channel);
  if (ch?.isTextBased()) await ch.send({ embeds: [util.embed({ description: util.fill(W.leaveMessage, vars(member)), color: '#6C757D' })] }).catch(() => {});
}

module.exports = {
  name: 'welcome',
  buttons: { verify: onVerify },
  events: { guildMemberAdd: onJoin, guildMemberRemove: onLeave },
  panels: [{ name: 'Règlement', channel: V.channel, build: buildRules }],
};
