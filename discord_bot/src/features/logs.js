// Journalisation : messages supprimés/modifiés, arrivées/départs, rôles, pseudos, vocal, bans.
// + synchronisation automatique du rôle « Staff » commun à tous les grades.
const { AuditLogEvent } = require('discord.js');
const util = require('../lib/util');
const { log } = require('../lib/logger');

const C = util.COLORS;

async function onMessageDelete(client, message) {
  if (!message.guild || message.author?.bot) return;
  if (message.partial && !message.content) {
    return log(message.guild, 'messages', { title: '🗑️ Message supprimé', description: `Dans ${message.channel} (message trop ancien, contenu inconnu)`, color: C.error });
  }
  const e = util.embed({ title: '🗑️ Message supprimé', color: C.error })
    .setAuthor({ name: `${message.author.tag} (${message.author.id})`, iconURL: message.author.displayAvatarURL() })
    .setDescription(`Dans ${message.channel}\n\n${util.truncate(message.content || '*(pas de texte)*', 3500)}`);
  if (message.attachments.size) e.addFields({ name: 'Pièces jointes', value: util.truncate(message.attachments.map((a) => a.name).join(', '), 1024) });
  return log(message.guild, 'messages', e);
}

async function onBulkDelete(client, messages, channel) {
  return log(channel.guild, 'messages', { title: '🧹 Suppression en masse', description: `${messages.size} messages supprimés dans ${channel}`, color: C.error });
}

async function onMessageUpdate(client, before, after) {
  if (!after.guild || after.author?.bot || before.content === after.content || before.partial) return;
  const e = util.embed({ title: '✏️ Message modifié', color: C.warn })
    .setAuthor({ name: `${after.author.tag} (${after.author.id})`, iconURL: after.author.displayAvatarURL() })
    .setDescription(`Dans ${after.channel} — [voir le message](${after.url})`)
    .addFields(
      { name: 'Avant', value: util.truncate(before.content || '—', 1024) },
      { name: 'Après', value: util.truncate(after.content || '—', 1024) },
    );
  return log(after.guild, 'messages', e);
}

async function onJoin(client, member) {
  const age = Date.now() - member.user.createdTimestamp;
  const e = util.embed({ title: '📥 Arrivée', color: C.ok })
    .setAuthor({ name: `${member.user.tag} (${member.id})`, iconURL: member.user.displayAvatarURL() })
    .setDescription(`${member} — membre n°${member.guild.memberCount}`)
    .addFields({ name: 'Compte créé', value: `${util.ts(member.user.createdAt, 'R')}${age < 7 * 864e5 ? ' ⚠️ **compte récent**' : ''}` });
  return log(member.guild, 'members', e);
}

async function onLeave(client, member) {
  const roles = member.roles?.cache.filter((r) => r.id !== member.guild.id).map((r) => `${r}`).join(' ') || '—';
  const e = util.embed({ title: '📤 Départ', color: C.error })
    .setAuthor({ name: `${member.user.tag} (${member.id})`, iconURL: member.user.displayAvatarURL() })
    .addFields(
      { name: 'Arrivé', value: member.joinedAt ? util.ts(member.joinedAt, 'R') : '?', inline: true },
      { name: 'Rôles', value: util.truncate(roles, 1024) },
    );
  return log(member.guild, 'members', e);
}

async function syncStaffRole(member) {
  const cfg = util.config;
  const staffRole = util.role(member.guild, cfg.staffSyncRoleKey);
  if (!staffRole) return;
  const isRank = cfg.staffRoleKeys.some((k) => {
    const r = util.role(member.guild, k);
    return r && member.roles.cache.has(r.id);
  });
  const has = member.roles.cache.has(staffRole.id);
  if (isRank && !has) await member.roles.add(staffRole, 'Grade staff détecté').catch(() => {});
  if (!isRank && has) await member.roles.remove(staffRole, 'Plus aucun grade staff').catch(() => {});
}

async function onMemberUpdate(client, before, after) {
  if (before.partial) return;
  const added = after.roles.cache.filter((r) => !before.roles.cache.has(r.id));
  const removed = before.roles.cache.filter((r) => !after.roles.cache.has(r.id));
  if (added.size || removed.size) {
    await syncStaffRole(after);
    const e = util.embed({ title: '🎭 Rôles modifiés', color: C.info })
      .setAuthor({ name: `${after.user.tag} (${after.id})`, iconURL: after.user.displayAvatarURL() })
      .setDescription(`${after}`);
    if (added.size) e.addFields({ name: 'Ajoutés', value: util.truncate(added.map((r) => `${r}`).join(' '), 1024) });
    if (removed.size) e.addFields({ name: 'Retirés', value: util.truncate(removed.map((r) => `${r}`).join(' '), 1024) });
    await log(after.guild, 'members', e);
  }
  if (before.nickname !== after.nickname) {
    await log(after.guild, 'members', { title: '🏷️ Pseudo modifié', description: `${after}\n**Avant :** ${before.nickname || '—'}\n**Après :** ${after.nickname || '—'}`, color: C.info });
  }
  if (!before.premiumSince && after.premiumSince) {
    await log(after.guild, 'members', { title: '💜 Nouveau boost', description: `${after} vient de booster le serveur !`, color: '#F47FFF' });
  }
}

async function onVoice(client, before, after) {
  const member = after.member || before.member;
  if (!member || member.user.bot || before.channelId === after.channelId) return;
  let text;
  if (!before.channelId) text = `🟢 ${member} a rejoint ${after.channel}`;
  else if (!after.channelId) text = `🔴 ${member} a quitté ${before.channel}`;
  else text = `🔁 ${member} : ${before.channel} → ${after.channel}`;
  return log(member.guild, 'voice', { description: text, color: C.info });
}

async function onBan(client, ban) {
  // Bans faits sans le bot (clic droit → bannir) : ceux du bot sont déjà loggés par /ban.
  if (require('./moderation').botBans.has(ban.user.id)) return null;
  let by = '';
  await new Promise((r) => setTimeout(r, 1500)); // le journal d'audit est parfois écrit après l'événement
  try {
    const audit = await ban.guild.fetchAuditLogs({ type: AuditLogEvent.MemberBanAdd, limit: 5 });
    const entry = audit.entries.find((e) => e.target?.id === ban.user.id);
    if (entry) by = `\nPar <@${entry.executorId}>${entry.reason ? ` — ${entry.reason}` : ''}`;
  } catch { /* pas la permission de lire le journal d'audit */ }
  return log(ban.guild, 'moderation', { title: '🔨 Bannissement (manuel)', description: `${ban.user.tag} (${ban.user.id})${by}`, color: C.error });
}

module.exports = {
  name: 'logs',
  events: {
    messageDelete: onMessageDelete,
    messageDeleteBulk: onBulkDelete,
    messageUpdate: onMessageUpdate,
    guildMemberAdd: onJoin,
    guildMemberRemove: onLeave,
    guildMemberUpdate: onMemberUpdate,
    voiceStateUpdate: onVoice,
    guildBanAdd: onBan,
  },
  syncStaffRole,
};
