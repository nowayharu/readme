// Niveaux : XP par message (avec cooldown) et par minute en vocal, rôles de récompense, classement.
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const util = require('../lib/util');
const db = require('../lib/db');
const automod = require('./automod');

const L = util.config.levels;

/** XP pour passer du niveau n au niveau n+1 (courbe douce puis plus exigeante). */
const xpForNext = (n) => 5 * n * n + 50 * n + 100;

function levelFromXp(xp) {
  let level = 0;
  let rest = xp;
  while (rest >= xpForNext(level)) { rest -= xpForNext(level); level++; }
  return { level, current: rest, needed: xpForNext(level) };
}

function profile(userId) {
  const store = db.get();
  return (store.levels[userId] ||= { xp: 0, level: 0, lastMsgAt: 0, messages: 0, voiceMinutes: 0 });
}

function bar(current, needed, size = 14) {
  const filled = Math.round((current / needed) * size);
  return `${'▰'.repeat(filled)}${'▱'.repeat(size - filled)}`;
}

async function syncRewards(member, level) {
  const rewards = Object.entries(L.rewards || {}).map(([lvl, key]) => [Number(lvl), util.role(member.guild, key)]).filter(([, r]) => r);
  const earned = rewards.filter(([lvl]) => level >= lvl);
  const keep = L.stackRewards ? earned : earned.slice(-1);
  const keepIds = new Set(keep.map(([, r]) => r.id));
  for (const [, r] of rewards) {
    const has = member.roles.cache.has(r.id);
    if (keepIds.has(r.id) && !has) await member.roles.add(r, 'Récompense de niveau').catch(() => {});
    if (!keepIds.has(r.id) && has) await member.roles.remove(r, 'Récompense de niveau').catch(() => {});
  }
  return keep.length ? keep[keep.length - 1][1] : null;
}

async function grant(member, amount, sourceChannel) {
  const p = profile(member.id);
  p.xp += amount;
  const { level } = levelFromXp(p.xp);
  const up = level > p.level;
  p.level = level;
  db.save();
  if (!up) return;
  await syncRewards(member, level);
  const unlocked = util.role(member.guild, (L.rewards || {})[String(level)]);
  const ch = util.channel(member.guild, L.announceChannel) || sourceChannel;
  if (!ch?.isTextBased()) return;
  await ch.send({
    content: `${member}`,
    embeds: [util.embed({ description: `🎉 GG ${member}, tu passes **niveau ${level}** !${unlocked ? `\nTu débloques le rôle ${unlocked} 🏅` : ''}` })],
    allowedMentions: { users: [member.id] },
  }).catch(() => {});
}

async function onMessage(client, message) {
  if (!L.enabled || !message.guild || message.author.bot || !message.member) return;
  if ((L.ignoredChannels || []).some((k) => util.channel(message.guild, k)?.id === message.channelId)) return;
  if (automod.check(message)) return; // message supprimé par l'automod : pas d'XP
  const p = profile(message.author.id);
  p.messages++;
  if (Date.now() - p.lastMsgAt < L.cooldownSeconds * 1000) { db.save(); return; }
  p.lastMsgAt = Date.now();
  await grant(message.member, L.xpMin + Math.floor(Math.random() * (L.xpMax - L.xpMin + 1)), message.channel);
}

// XP vocale : chaque minute, pour les membres réellement en conversation.
function voiceTick(client) {
  if (!L.enabled || !L.voiceXpPerMinute) return;
  for (const guild of client.guilds.cache.values()) {
    if (process.env.GUILD_ID && guild.id !== process.env.GUILD_ID) continue;
    for (const ch of guild.channels.cache.filter((c) => c.isVoiceBased()).values()) {
      if (ch.id === guild.afkChannelId) continue;
      const humans = ch.members.filter((m) => !m.user.bot);
      if (humans.size < 2) continue; // seul dans un salon = pas d'XP
      for (const m of humans.values()) {
        if (m.voice.selfDeaf || m.voice.serverDeaf || m.voice.selfMute) continue;
        profile(m.id).voiceMinutes++;
        grant(m, L.voiceXpPerMinute).catch(() => {});
      }
    }
  }
}

// ---------------------------------------------------------------------------
const rang = new SlashCommandBuilder().setName('rang').setDescription('Voir ton niveau (ou celui d\'un membre)')
  .addUserOption((o) => o.setName('membre').setDescription('Membre'));

async function execRang(i) {
  const user = i.options.getUser('membre') || i.user;
  const p = db.get().levels[user.id] || { xp: 0, messages: 0, voiceMinutes: 0 };
  const { level, current, needed } = levelFromXp(p.xp);
  const ranking = Object.entries(db.get().levels).sort((a, b) => b[1].xp - a[1].xp);
  const pos = ranking.findIndex(([id]) => id === user.id) + 1;
  const e = util.embed({ title: `📈 ${user.username}` }).setThumbnail(user.displayAvatarURL({ size: 256 }))
    .setDescription(`**Niveau ${level}** — rang **#${pos || '—'}**\n${bar(current, needed)} \`${current}/${needed} XP\``)
    .addFields(
      { name: 'XP totale', value: `${p.xp}`, inline: true },
      { name: 'Messages', value: `${p.messages}`, inline: true },
      { name: 'Vocal', value: util.formatDuration(p.voiceMinutes * 6e4), inline: true },
    );
  return i.reply({ embeds: [e] });
}

const classement = new SlashCommandBuilder().setName('classement').setDescription('Top des membres les plus actifs')
  .addIntegerOption((o) => o.setName('page').setDescription('Page').setMinValue(1));

async function execClassement(i) {
  const page = (i.options.getInteger('page') || 1) - 1;
  const ranking = Object.entries(db.get().levels).sort((a, b) => b[1].xp - a[1].xp);
  const slice = ranking.slice(page * 10, page * 10 + 10);
  if (!slice.length) return util.fail(i, 'Personne à cette page.');
  const medals = ['🥇', '🥈', '🥉'];
  const lines = slice.map(([id, p], n) => {
    const rank = page * 10 + n;
    return `${medals[rank] || `**${rank + 1}.**`} <@${id}> — niv. **${levelFromXp(p.xp).level}** (${p.xp} XP)`;
  });
  const mine = ranking.findIndex(([id]) => id === i.user.id);
  return i.reply({ embeds: [util.embed({ title: `🏆 Classement — page ${page + 1}/${Math.ceil(ranking.length / 10)}`, description: `${lines.join('\n')}\n\nToi : #${mine + 1 || '—'}` })], allowedMentions: { parse: [] } });
}

const admin = new SlashCommandBuilder().setName('xp').setDescription('Gérer l\'XP (admin)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((s) => s.setName('ajouter').setDescription('Ajouter (ou retirer avec un nombre négatif) de l\'XP')
    .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
    .addIntegerOption((o) => o.setName('xp').setDescription('Quantité').setRequired(true)))
  .addSubcommand((s) => s.setName('niveau').setDescription('Fixer le niveau d\'un membre')
    .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
    .addIntegerOption((o) => o.setName('niveau').setDescription('Niveau').setRequired(true).setMinValue(0).setMaxValue(500)))
  .addSubcommand((s) => s.setName('reset').setDescription('Remettre un membre à zéro')
    .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true)));

async function execAdmin(i) {
  const sub = i.options.getSubcommand();
  const member = i.options.getMember('membre');
  const p = profile(i.options.getUser('membre').id);
  if (sub === 'ajouter') p.xp = Math.max(0, p.xp + i.options.getInteger('xp'));
  if (sub === 'niveau') { let xp = 0; for (let n = 0; n < i.options.getInteger('niveau'); n++) xp += xpForNext(n); p.xp = xp; }
  if (sub === 'reset') Object.assign(p, { xp: 0, level: 0, messages: 0, voiceMinutes: 0 });
  p.level = levelFromXp(p.xp).level;
  db.save();
  if (member) await syncRewards(member, p.level);
  return util.ok(i, `${i.options.getUser('membre')} : niveau ${p.level} (${p.xp} XP).`);
}

module.exports = {
  name: 'levels',
  commands: [{ data: rang, execute: execRang }, { data: classement, execute: execClassement }, { data: admin, execute: execAdmin }],
  events: { messageCreate: onMessage },
  init(client) { setInterval(() => voiceTick(client), 60000); },
  levelFromXp,
  xpForNext,
};
