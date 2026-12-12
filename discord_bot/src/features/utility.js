// Commandes utilitaires : aide, profil, infos serveur, avatar, ping.
const { SlashCommandBuilder } = require('discord.js');
const util = require('../lib/util');
const db = require('../lib/db');

const aide = new SlashCommandBuilder().setName('aide').setDescription('Liste des commandes');
async function execAide(i) {
  const staff = util.isStaff(i.member);
  const e = util.embed({ title: `📖 Aide — ${util.config.serverName}` }).addFields(
    { name: '👤 Membres', value: '`/serveur` statut et IP\n`/rang` ton niveau · `/classement`\n`/suggestion` proposer une idée\n`/profil` · `/avatar` · `/infos-serveur`\n`/vocal` gérer ton vocal temporaire' },
    { name: '🎫 Tickets', value: `Menu dans ${util.channel(i.guild, util.config.tickets.panelChannel) || '#ouvrir-un-ticket'}\n\`/ticket fermer\`` },
  );
  if (staff) {
    e.addFields(
      { name: '🛡️ Modération', value: '`/warn` `/warns` `/unwarn` `/mute` `/unmute` `/kick` `/ban` `/unban`\n`/clear` `/lock` `/unlock` `/slowmode`' },
      { name: '📝 Staff', value: '`/whitelist` `/ticket ajouter|retirer|renommer`\n`/annonce` `/sondage` `/dire` `/giveaway`' },
      { name: '⚙️ Admin', value: '`/setup apercu|appliquer|panneaux|exporter|importer|verifier`\n`/xp`' },
    );
  }
  return i.reply({ embeds: [e], flags: 64 });
}

const profil = new SlashCommandBuilder().setName('profil').setDescription('Infos sur un membre')
  .addUserOption((o) => o.setName('membre').setDescription('Membre'));
async function execProfil(i) {
  if (i.options.getUser('membre') && !i.options.getMember('membre')) return util.fail(i, 'Ce membre n\'est plus sur le serveur.');
  const member = i.options.getMember('membre') || i.member;
  const u = member.user;
  const store = db.get();
  const lv = store.levels[u.id];
  const { levelFromXp } = require('./levels');
  const wl = store.applications[u.id];
  const e = util.embed({ title: `👤 ${member.displayName}` }).setThumbnail(u.displayAvatarURL({ size: 256 })).addFields(
    { name: 'Compte créé', value: util.ts(u.createdAt, 'D'), inline: true },
    { name: 'Arrivé le', value: member.joinedAt ? util.ts(member.joinedAt, 'D') : '?', inline: true },
    { name: 'Niveau', value: lv ? `${levelFromXp(lv.xp).level} (${lv.xp} XP)` : '0', inline: true },
    { name: 'Whitelist', value: wl ? { pending: '⏳ En attente', accepted: '✅ Oui', refused: '⛔ Refusée' }[wl.status] || wl.status : '—', inline: true },
    { name: 'Rôles', value: util.truncate(member.roles.cache.filter((r) => r.id !== i.guild.id).sort((a, b) => b.position - a.position).map((r) => `${r}`).join(' ') || '—', 1024) },
  );
  if (util.isStaff(i.member)) {
    const warns = (store.warns[u.id] || []).length;
    e.addFields({ name: '⚠️ Avertissements', value: String(warns), inline: true }, { name: 'ID', value: u.id, inline: true });
  }
  return i.reply({ embeds: [e], flags: 64 });
}

const infos = new SlashCommandBuilder().setName('infos-serveur').setDescription('Infos sur le Discord');
async function execInfos(i) {
  const g = i.guild;
  const e = util.embed({ title: `🏙️ ${g.name}` }).setThumbnail(g.iconURL({ size: 256 })).addFields(
    { name: 'Membres', value: `${g.memberCount}`, inline: true },
    { name: 'Boosts', value: `${g.premiumSubscriptionCount || 0} (niveau ${g.premiumTier})`, inline: true },
    { name: 'Créé le', value: util.ts(g.createdAt, 'D'), inline: true },
    { name: 'Salons', value: `${g.channels.cache.size}`, inline: true },
    { name: 'Rôles', value: `${g.roles.cache.size}`, inline: true },
    { name: 'Propriétaire', value: `<@${g.ownerId}>`, inline: true },
  );
  return i.reply({ embeds: [e] });
}

const avatar = new SlashCommandBuilder().setName('avatar').setDescription('Afficher un avatar')
  .addUserOption((o) => o.setName('membre').setDescription('Membre'));
async function execAvatar(i) {
  const u = i.options.getUser('membre') || i.user;
  return i.reply({ embeds: [util.embed({ title: u.username }).setImage(u.displayAvatarURL({ size: 1024 }))] });
}

const ping = new SlashCommandBuilder().setName('ping').setDescription('Latence du bot');
async function execPing(i) {
  return util.reply(i, `🏓 ${i.client.ws.ping} ms`);
}

module.exports = {
  name: 'utility',
  commands: [
    { data: aide, execute: execAide },
    { data: profil, execute: execProfil },
    { data: infos, execute: execInfos },
    { data: avatar, execute: execAvatar },
    { data: ping, execute: execPing },
  ],
};
