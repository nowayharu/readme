// Automod : invitations, liens, mentions de masse, majuscules, mots interdits, spam.
const { PermissionFlagsBits } = require('discord.js');
const util = require('../lib/util');
const { log } = require('../lib/logger');

const A = util.config.automod;
const INVITE = /(discord\.(gg|io|me|li)|discord(app)?\.com\/invite)\/\S+/i;
const LINK = /https?:\/\/\S+/i;

// userId -> timestamps des derniers messages
const recent = new Map();

function exempt(member) {
  if (!member) return true;
  if (member.permissions.has(PermissionFlagsBits.ManageMessages)) return true;
  return util.hasAnyRole(member, A.exemptRoleKeys);
}

function check(message) {
  const content = message.content || '';
  if (A.antiInvite && INVITE.test(content)) return 'Invitation Discord';
  if (A.antiLinks && LINK.test(content)) {
    const allowed = (A.allowedLinkChannels || []).map((k) => util.channel(message.guild, k)?.id);
    if (!allowed.includes(message.channelId)) return 'Lien non autorisé';
  }
  if (A.maxMentions && message.mentions.users.size + message.mentions.roles.size > A.maxMentions) return 'Mentions de masse';
  if (A.maxCapsPercent && content.length >= (A.capsMinLength || 15)) {
    const letters = content.replace(/[^a-zA-ZÀ-ÿ]/g, '');
    const caps = letters.replace(/[^A-ZÀ-Þ]/g, '');
    if (letters.length >= (A.capsMinLength || 15) && (caps.length / letters.length) * 100 > A.maxCapsPercent) return 'Abus de majuscules';
  }
  if (A.bannedWords?.length) {
    const norm = util.normalize(content);
    const word = A.bannedWords.find((w) => new RegExp(`(^|\\s)${util.normalize(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|\\s)`).test(norm));
    if (word) return 'Mot interdit';
  }
  return null;
}

async function onMessage(client, message) {
  if (!A.enabled || !message.guild || message.author.bot || !message.member) return;
  if (exempt(message.member)) return;

  // Spam : trop de messages en peu de temps → timeout
  if (A.antiSpam?.enabled) {
    const now = Date.now();
    const list = (recent.get(message.author.id) || []).filter((t) => now - t < A.antiSpam.intervalSeconds * 1000);
    list.push(now);
    recent.set(message.author.id, list);
    if (list.length >= A.antiSpam.maxMessages) {
      recent.delete(message.author.id);
      const ms = A.antiSpam.timeoutMinutes * 6e4;
      await message.member.timeout(ms, 'Automod : spam').catch(() => {});
      const msgs = await message.channel.messages.fetch({ limit: 30 }).catch(() => null);
      if (msgs) await message.channel.bulkDelete(msgs.filter((m) => m.author.id === message.author.id && now - m.createdTimestamp < 30000), true).catch(() => {});
      await message.channel.send({ embeds: [util.embed({ description: `🔇 ${message.author} rendu muet ${A.antiSpam.timeoutMinutes} min pour spam.`, color: util.COLORS.warn })] })
        .then((m) => setTimeout(() => m.delete().catch(() => {}), 10000)).catch(() => {});
      await log(message.guild, 'moderation', { title: '🤖 Automod — spam', description: `${message.author} rendu muet ${A.antiSpam.timeoutMinutes} min dans ${message.channel}`, color: util.COLORS.warn });
      return;
    }
  }

  const reason = check(message);
  if (!reason) return;
  await message.delete().catch(() => {});
  const notice = await message.channel.send({ content: `${message.author}`, embeds: [util.embed({ description: `🚫 Message supprimé : **${reason}**.`, color: util.COLORS.warn })] }).catch(() => null);
  if (notice) setTimeout(() => notice.delete().catch(() => {}), 8000);
  await log(message.guild, 'moderation', util.embed({ title: `🤖 Automod — ${reason}`, color: util.COLORS.warn })
    .setDescription(`${message.author} dans ${message.channel}\n\`\`\`${util.truncate(message.content.replace(/`/g, 'ˋ'), 900)}\`\`\``));
}

// Nettoyage mémoire régulier
setInterval(() => {
  const now = Date.now();
  for (const [id, list] of recent) if (!list.some((t) => now - t < 60000)) recent.delete(id);
}, 60000).unref();

module.exports = { name: 'automod', events: { messageCreate: onMessage }, check };
