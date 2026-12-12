// Modération : ban/kick/mute/warn avec sanctions automatiques par paliers, purge, verrouillage de salon.
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const util = require('../lib/util');
const db = require('../lib/db');
const { log } = require('../lib/logger');

const MAX_TIMEOUT = 28 * 864e5; // limite Discord
// Bans faits par le bot (déjà loggés) : le log des bans « manuels » les ignore.
const botBans = new Set();
function markBotBan(id) { botBans.add(id); setTimeout(() => botBans.delete(id), 60000).unref(); }

function addCase(type, target, mod, reason, extra = {}) {
  const store = db.get();
  const c = { id: store.modCases.length + 1, type, targetId: target.id, modId: mod.id, reason, at: Date.now(), ...extra };
  store.modCases.push(c);
  db.save();
  return c;
}

async function modLog(guild, c, target, mod) {
  const icons = { ban: '🔨', unban: '♻️', kick: '👢', timeout: '🔇', untimeout: '🔊', warn: '⚠️', unwarn: '🧽', clear: '🧹' };
  const e = util.embed({ title: `${icons[c.type] || '🛡️'} ${c.type.toUpperCase()} — dossier #${c.id}`, color: ['ban', 'kick'].includes(c.type) ? util.COLORS.error : util.COLORS.warn })
    .addFields(
      { name: 'Membre', value: `${target} (${target.id})`, inline: true },
      { name: 'Modérateur', value: `${mod}`, inline: true },
      ...(c.duration ? [{ name: 'Durée', value: util.formatDuration(c.duration), inline: true }] : []),
      { name: 'Raison', value: util.truncate(c.reason || '—', 1024) },
    );
  await log(guild, 'moderation', e);
}

async function dm(user, guild, text) {
  await user.send({ embeds: [util.embed({ description: `**${guild.name}** — ${text}`, color: util.COLORS.warn })] }).catch(() => {});
}

/** Vérifie que le modérateur ET le bot peuvent agir sur la cible. Retourne un message d'erreur ou null. */
function hierarchyError(interaction, member) {
  if (!member) return null;
  if (member.id === interaction.user.id) return 'Tu ne peux pas te sanctionner toi-même.';
  if (member.id === interaction.guild.ownerId) return 'Impossible de sanctionner le propriétaire du serveur.';
  if (interaction.member.roles.highest.position <= member.roles.highest.position && interaction.user.id !== interaction.guild.ownerId) {
    return 'Ce membre a un rôle égal ou supérieur au tien.';
  }
  if (!member.manageable) return 'Le rôle du bot est en dessous de ce membre : monte-le dans les paramètres des rôles.';
  return null;
}

/** Sanctions automatiques après un warn (paliers de config.warns.thresholds). */
async function applyThreshold(guild, member, count, botUser) {
  const step = [...util.config.warns.thresholds].reverse().find((t) => t.count === count);
  if (!step || !member) return null;
  const reason = `Sanction automatique : ${count} avertissements`;
  try {
    if (step.action === 'timeout') {
      const ms = Math.min(step.minutes * 6e4, MAX_TIMEOUT);
      await member.timeout(ms, reason);
      await modLog(guild, addCase('timeout', member.user, botUser, reason, { duration: ms }), member.user, botUser);
      return `🔇 Exclu temporairement ${util.formatDuration(ms)}`;
    }
    if (step.action === 'kick') {
      await dm(member.user, guild, `Tu as été expulsé : ${reason}`);
      await member.kick(reason);
      await modLog(guild, addCase('kick', member.user, botUser, reason), member.user, botUser);
      return '👢 Expulsé';
    }
    if (step.action === 'ban') {
      await dm(member.user, guild, `Tu as été banni : ${reason}`);
      markBotBan(member.id);
      await member.ban({ reason });
      await modLog(guild, addCase('ban', member.user, botUser, reason), member.user, botUser);
      return '🔨 Banni';
    }
  } catch (err) {
    return `⚠️ Sanction automatique impossible : ${err.message}`;
  }
  return null;
}

async function warn(guild, user, mod, reason) {
  const store = db.get();
  const list = (store.warns[user.id] ||= []);
  const w = { id: ++store.warnSeq, reason, modId: mod.id, at: Date.now() };
  list.push(w);
  db.save();
  await modLog(guild, addCase('warn', user, mod, reason), user, mod);
  if (util.config.warns.dmUser) await dm(user, guild, `Tu as reçu un avertissement (${list.length} au total) : ${reason}`);
  const member = await guild.members.fetch(user.id).catch(() => null);
  const auto = await applyThreshold(guild, member, list.length, mod);
  return { warn: w, count: list.length, auto };
}

// ---------------------------------------------------------------------------
const reasonOpt = (o) => o.setName('raison').setDescription('Raison').setMaxLength(500);
const commands = [];
const cmd = (data, execute) => commands.push({ data, execute });

cmd(new SlashCommandBuilder().setName('ban').setDescription('Bannir un membre')
  .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
  .addUserOption((o) => o.setName('membre').setDescription('Membre (ou ID)').setRequired(true))
  .addStringOption(reasonOpt)
  .addIntegerOption((o) => o.setName('supprimer_messages').setDescription('Supprimer ses messages des X derniers jours').setMinValue(0).setMaxValue(7)),
async (i) => {
  const user = i.options.getUser('membre');
  const member = i.options.getMember('membre');
  const err = hierarchyError(i, member);
  if (err) return util.fail(i, err);
  const reason = i.options.getString('raison') || 'Aucune raison';
  await dm(user, i.guild, `Tu as été banni. Raison : ${reason}`);
  markBotBan(user.id);
  await i.guild.members.ban(user.id, { reason: `${reason} (par ${i.user.tag})`, deleteMessageSeconds: (i.options.getInteger('supprimer_messages') || 0) * 86400 });
  const c = addCase('ban', user, i.user, reason);
  await modLog(i.guild, c, user, i.user);
  return util.ok(i, `${user.tag} a été banni (dossier #${c.id}).`);
});

cmd(new SlashCommandBuilder().setName('unban').setDescription('Débannir un utilisateur')
  .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
  .addStringOption((o) => o.setName('id').setDescription('ID Discord').setRequired(true))
  .addStringOption(reasonOpt),
async (i) => {
  const id = i.options.getString('id').replace(/\D/g, '');
  const reason = i.options.getString('raison') || 'Aucune raison';
  const user = await i.client.users.fetch(id).catch(() => null);
  if (!user) return util.fail(i, 'Utilisateur introuvable.');
  try { await i.guild.members.unban(id, reason); } catch { return util.fail(i, 'Cet utilisateur n\'est pas banni.'); }
  const c = addCase('unban', user, i.user, reason);
  await modLog(i.guild, c, user, i.user);
  return util.ok(i, `${user.tag} a été débanni.`);
});

cmd(new SlashCommandBuilder().setName('kick').setDescription('Expulser un membre')
  .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
  .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
  .addStringOption(reasonOpt),
async (i) => {
  const member = i.options.getMember('membre');
  if (!member) return util.fail(i, 'Ce membre n\'est pas sur le serveur.');
  const err = hierarchyError(i, member);
  if (err) return util.fail(i, err);
  const reason = i.options.getString('raison') || 'Aucune raison';
  await dm(member.user, i.guild, `Tu as été expulsé. Raison : ${reason}`);
  await member.kick(`${reason} (par ${i.user.tag})`);
  const c = addCase('kick', member.user, i.user, reason);
  await modLog(i.guild, c, member.user, i.user);
  return util.ok(i, `${member.user.tag} a été expulsé (dossier #${c.id}).`);
});

cmd(new SlashCommandBuilder().setName('mute').setDescription('Exclure temporairement (timeout)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
  .addStringOption((o) => o.setName('duree').setDescription('Ex : 10m, 2h, 1j, 1h30m (max 28j)').setRequired(true))
  .addStringOption(reasonOpt),
async (i) => {
  const member = i.options.getMember('membre');
  if (!member) return util.fail(i, 'Ce membre n\'est pas sur le serveur.');
  const err = hierarchyError(i, member);
  if (err) return util.fail(i, err);
  const ms = util.parseDuration(i.options.getString('duree'));
  if (!ms || ms > MAX_TIMEOUT) return util.fail(i, 'Durée invalide. Exemples : `10m`, `2h`, `1j`, `1h30m` (28 jours maximum).');
  const reason = i.options.getString('raison') || 'Aucune raison';
  await member.timeout(ms, `${reason} (par ${i.user.tag})`);
  await dm(member.user, i.guild, `Tu es rendu muet pour ${util.formatDuration(ms)}. Raison : ${reason}`);
  const c = addCase('timeout', member.user, i.user, reason, { duration: ms });
  await modLog(i.guild, c, member.user, i.user);
  return util.ok(i, `${member} est muet jusqu'à ${util.ts(Date.now() + ms, 't')} (dossier #${c.id}).`);
});

cmd(new SlashCommandBuilder().setName('unmute').setDescription('Retirer l\'exclusion temporaire')
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
  .addStringOption(reasonOpt),
async (i) => {
  const member = i.options.getMember('membre');
  if (!member) return util.fail(i, 'Ce membre n\'est pas sur le serveur.');
  if (!member.isCommunicationDisabled()) return util.fail(i, 'Ce membre n\'est pas muet.');
  const reason = i.options.getString('raison') || 'Aucune raison';
  await member.timeout(null, reason);
  const c = addCase('untimeout', member.user, i.user, reason);
  await modLog(i.guild, c, member.user, i.user);
  return util.ok(i, `${member} peut de nouveau parler.`);
});

cmd(new SlashCommandBuilder().setName('warn').setDescription('Avertir un membre')
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
  .addStringOption((o) => o.setName('raison').setDescription('Raison').setRequired(true).setMaxLength(500)),
async (i) => {
  const user = i.options.getUser('membre');
  const err = hierarchyError(i, i.options.getMember('membre'));
  if (err && !err.startsWith('Le rôle du bot')) return util.fail(i, err);
  await i.deferReply({ flags: 64 });
  const { warn: w, count, auto } = await warn(i.guild, user, i.user, i.options.getString('raison'));
  return util.ok(i, `${user} a reçu l'avertissement #${w.id} (${count} au total).${auto ? `\n${auto}` : ''}`);
});

cmd(new SlashCommandBuilder().setName('warns').setDescription('Voir les avertissements d\'un membre')
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true)),
async (i) => {
  const user = i.options.getUser('membre');
  const list = db.get().warns[user.id] || [];
  const cases = db.get().modCases.filter((c) => c.targetId === user.id && c.type !== 'warn');
  const e = util.embed({ title: `⚠️ Casier de ${user.username}` }).setThumbnail(user.displayAvatarURL())
    .setDescription(list.length ? list.slice(-15).map((w) => `**#${w.id}** ${util.ts(w.at, 'd')} par <@${w.modId}> — ${util.truncate(w.reason, 150)}`).join('\n') : 'Aucun avertissement. 😇')
    .addFields({ name: 'Autres sanctions', value: cases.length ? cases.slice(-10).map((c) => `#${c.id} ${c.type} ${util.ts(c.at, 'd')} — ${util.truncate(c.reason, 80)}`).join('\n') : '—' });
  return i.reply({ embeds: [e], flags: 64 });
});

cmd(new SlashCommandBuilder().setName('unwarn').setDescription('Retirer un avertissement')
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true))
  .addIntegerOption((o) => o.setName('numero').setDescription('Numéro du warn (vide = tous)')),
async (i) => {
  const user = i.options.getUser('membre');
  const store = db.get();
  const list = store.warns[user.id] || [];
  const n = i.options.getInteger('numero');
  if (n == null) {
    delete store.warns[user.id];
  } else {
    const idx = list.findIndex((w) => w.id === n);
    if (idx === -1) return util.fail(i, `Aucun warn #${n} pour ${user}.`);
    list.splice(idx, 1);
  }
  db.save();
  const c = addCase('unwarn', user, i.user, n == null ? 'Tous les warns retirés' : `Warn #${n} retiré`);
  await modLog(i.guild, c, user, i.user);
  return util.ok(i, n == null ? `Tous les warns de ${user} sont effacés.` : `Warn #${n} retiré.`);
});

cmd(new SlashCommandBuilder().setName('clear').setDescription('Supprimer des messages')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addIntegerOption((o) => o.setName('nombre').setDescription('1 à 100').setRequired(true).setMinValue(1).setMaxValue(100))
  .addUserOption((o) => o.setName('membre').setDescription('Seulement les messages de ce membre')),
async (i) => {
  await i.deferReply({ flags: 64 });
  const n = i.options.getInteger('nombre');
  const user = i.options.getUser('membre');
  let msgs = await i.channel.messages.fetch({ limit: 100 });
  if (user) msgs = msgs.filter((m) => m.author.id === user.id);
  msgs = [...msgs.values()].slice(0, n);
  const deleted = await i.channel.bulkDelete(msgs, true); // true = ignore les messages de +14 jours
  await log(i.guild, 'moderation', { title: '🧹 Purge', description: `${deleted.size} message(s) dans ${i.channel} par ${i.user}${user ? ` (de ${user})` : ''}` });
  return util.ok(i, `${deleted.size} message(s) supprimé(s).${deleted.size < msgs.length ? ' Les messages de plus de 14 jours ne peuvent pas être supprimés en masse.' : ''}`);
});

cmd(new SlashCommandBuilder().setName('lock').setDescription('Verrouiller le salon (plus personne ne peut écrire)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .addStringOption(reasonOpt),
async (i) => {
  const store = db.get();
  store.locks ||= {};
  if (store.locks[i.channelId]) return util.fail(i, 'Ce salon est déjà verrouillé. Utilise /unlock.');
  await i.deferReply();
  // On mémorise l'état exact de « Envoyer des messages » pour le restaurer tel quel au /unlock.
  const saved = {};
  const targets = [i.guild.roles.everyone, util.role(i.guild, 'membre'), util.role(i.guild, 'whitelist')].filter(Boolean);
  for (const r of targets) {
    const ow = i.channel.permissionOverwrites.cache.get(r.id);
    if (!ow && r.id !== i.guild.id) continue;
    saved[r.id] = !ow ? 'none' : ow.allow.has(PermissionFlagsBits.SendMessages) ? 'allow' : ow.deny.has(PermissionFlagsBits.SendMessages) ? 'deny' : 'inherit';
    await i.channel.permissionOverwrites.edit(r, { SendMessages: false });
  }
  store.locks[i.channelId] = saved;
  db.save();
  await i.editReply({ embeds: [util.embed({ description: `🔒 Salon verrouillé.${i.options.getString('raison') ? ` Raison : ${i.options.getString('raison')}` : ''}`, color: util.COLORS.warn })] });
  return log(i.guild, 'moderation', { title: '🔒 Salon verrouillé', description: `${i.channel} par ${i.user}` });
});

cmd(new SlashCommandBuilder().setName('unlock').setDescription('Déverrouiller le salon')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
async (i) => {
  const store = db.get();
  const saved = store.locks?.[i.channelId];
  if (!saved) return util.fail(i, 'Ce salon n\'a pas été verrouillé avec /lock.');
  await i.deferReply();
  for (const [roleId, state] of Object.entries(saved)) {
    if (state === 'none') {
      const ow = i.channel.permissionOverwrites.cache.get(roleId);
      // L'overwrite n'existait pas avant : on le retire s'il ne contient plus que notre verrou.
      if (ow && ow.allow.bitfield === 0n && ow.deny.bitfield === PermissionFlagsBits.SendMessages) await i.channel.permissionOverwrites.delete(roleId);
      else if (ow) await i.channel.permissionOverwrites.edit(roleId, { SendMessages: null });
    } else {
      await i.channel.permissionOverwrites.edit(roleId, { SendMessages: { allow: true, deny: false, inherit: null }[state] });
    }
  }
  delete store.locks[i.channelId];
  db.save();
  await i.editReply({ embeds: [util.embed({ description: '🔓 Salon déverrouillé.', color: util.COLORS.ok })] });
  return log(i.guild, 'moderation', { title: '🔓 Salon déverrouillé', description: `${i.channel} par ${i.user}` });
});

cmd(new SlashCommandBuilder().setName('slowmode').setDescription('Mode lent du salon')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .addIntegerOption((o) => o.setName('secondes').setDescription('0 pour désactiver').setRequired(true).setMinValue(0).setMaxValue(21600)),
async (i) => {
  const s = i.options.getInteger('secondes');
  await i.channel.setRateLimitPerUser(s);
  return util.ok(i, s ? `Mode lent : ${s} s.` : 'Mode lent désactivé.');
});

module.exports = { name: 'moderation', commands, warn, addCase, modLog, botBans };
