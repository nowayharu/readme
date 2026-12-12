// Vocaux temporaires : rejoindre « ➕ Créer ton vocal » crée un salon perso, supprimé quand il se vide.
const { SlashCommandBuilder, ChannelType, PermissionFlagsBits, OverwriteType } = require('discord.js');
const util = require('../lib/util');
const db = require('../lib/db');

const TV = util.config.tempVoice;
const lockState = new Map(); // channelId -> état « Se connecter » avant verrouillage

async function onVoice(client, before, after) {
  if (!TV.enabled) return;
  const store = db.get();
  const guild = (after.guild || before.guild);

  // Départ d'un vocal temporaire vide → suppression
  if (before.channelId && store.tempVoices[before.channelId] && before.channelId !== after.channelId) {
    const ch = guild.channels.cache.get(before.channelId);
    if (ch && ch.members.filter((m) => !m.user.bot).size === 0) {
      await ch.delete('Vocal temporaire vide').catch(() => {});
      lockState.delete(before.channelId);
      delete store.tempVoices[before.channelId];
      db.save();
    }
  }

  // Arrivée dans le salon déclencheur → création
  const trigger = util.channel(guild, TV.triggerChannel);
  if (!trigger || after.channelId !== trigger.id || !after.member) return;
  const existing = Object.entries(store.tempVoices).find(([, owner]) => owner === after.member.id);
  if (existing && guild.channels.cache.has(existing[0])) {
    return after.member.voice.setChannel(existing[0]).catch(() => {});
  }
  const parent = util.channel(guild, TV.categoryKey) || trigger.parent;
  const ch = await guild.channels.create({
    name: util.fill(TV.nameFormat, { username: after.member.displayName }),
    type: ChannelType.GuildVoice,
    parent: parent?.id,
    userLimit: TV.userLimit || 0,
    permissionOverwrites: [
      ...(parent?.permissionOverwrites.cache.map((o) => ({ id: o.id, type: o.type, allow: o.allow.bitfield, deny: o.deny.bitfield })) || []),
      { id: after.member.id, type: OverwriteType.Member, allow: [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.MoveMembers, PermissionFlagsBits.MuteMembers, PermissionFlagsBits.Connect, PermissionFlagsBits.ViewChannel] },
    ],
    reason: 'Vocal temporaire',
  }).catch((e) => { console.error('[tempvoice]', e.message); return null; });
  if (!ch) return;
  store.tempVoices[ch.id] = after.member.id;
  db.save();
  await after.member.voice.setChannel(ch).catch(async () => {
    await ch.delete().catch(() => {});
    delete store.tempVoices[ch.id];
    db.save();
  });
}

// --- /vocal : gérer son salon --------------------------------------------
const data = new SlashCommandBuilder().setName('vocal').setDescription('Gérer ton vocal temporaire')
  .addSubcommand((s) => s.setName('nom').setDescription('Renommer').addStringOption((o) => o.setName('nom').setDescription('Nouveau nom').setRequired(true).setMaxLength(90)))
  .addSubcommand((s) => s.setName('limite').setDescription('Nombre de places').addIntegerOption((o) => o.setName('places').setDescription('0 = illimité').setRequired(true).setMinValue(0).setMaxValue(99)))
  .addSubcommand((s) => s.setName('verrouiller').setDescription('Plus personne ne peut entrer'))
  .addSubcommand((s) => s.setName('ouvrir').setDescription('Rouvrir le salon'))
  .addSubcommand((s) => s.setName('autoriser').setDescription('Laisser entrer quelqu\'un même verrouillé').addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true)))
  .addSubcommand((s) => s.setName('expulser').setDescription('Expulser et bloquer quelqu\'un').addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true)))
  .addSubcommand((s) => s.setName('transferer').setDescription('Donner le salon à quelqu\'un').addUserOption((o) => o.setName('membre').setDescription('Membre').setRequired(true)));

async function execute(i) {
  const ch = i.member.voice.channel;
  const store = db.get();
  if (!ch || !store.tempVoices[ch.id]) return util.fail(i, 'Tu dois être dans ton vocal temporaire.');
  if (store.tempVoices[ch.id] !== i.user.id && !util.isStaff(i.member)) return util.fail(i, 'Ce n\'est pas ton salon.');
  const sub = i.options.getSubcommand();
  const target = i.options.getUser('membre');
  const lockTargets = [i.guild.roles.everyone, util.role(i.guild, 'membre'), util.role(i.guild, 'whitelist')].filter((r) => r && ch.permissionOverwrites.cache.has(r.id));
  await i.deferReply({ flags: 64 });
  switch (sub) {
    case 'nom':
      // Discord limite à 2 renommages / 10 min : on n'attend pas la fin pour répondre.
      ch.setName(i.options.getString('nom')).catch(() => {});
      return util.ok(i, 'Renommage demandé (2 maximum par 10 minutes, imposé par Discord).');
    case 'limite': await ch.setUserLimit(i.options.getInteger('places')); return util.ok(i, 'Limite mise à jour.');
    case 'verrouiller': {
      if (lockState.has(ch.id)) return util.fail(i, 'Déjà verrouillé.');
      // On garde l'état exact de « Se connecter » pour le restaurer à l'identique.
      const saved = {};
      for (const r of lockTargets) {
        const ow = ch.permissionOverwrites.cache.get(r.id);
        saved[r.id] = ow.allow.has(PermissionFlagsBits.Connect) ? true : ow.deny.has(PermissionFlagsBits.Connect) ? false : null;
        await ch.permissionOverwrites.edit(r, { Connect: false });
      }
      lockState.set(ch.id, saved);
      return util.ok(i, '🔒 Salon verrouillé.');
    }
    case 'ouvrir': {
      const saved = lockState.get(ch.id);
      if (!saved) return util.fail(i, 'Le salon n\'est pas verrouillé.');
      for (const [id, v] of Object.entries(saved)) await ch.permissionOverwrites.edit(id, { Connect: v });
      lockState.delete(ch.id);
      return util.ok(i, '🔓 Salon ouvert.');
    }
    case 'autoriser': await ch.permissionOverwrites.edit(target.id, { Connect: true, ViewChannel: true }); return util.ok(i, `${target} peut entrer.`);
    case 'expulser': {
      if (target.id === i.user.id) return util.fail(i, 'Tu ne peux pas t\'expulser toi-même.');
      await ch.permissionOverwrites.edit(target.id, { Connect: false });
      const m = ch.members.get(target.id);
      if (m) await m.voice.disconnect().catch(() => {});
      return util.ok(i, `${target} est expulsé de ton salon.`);
    }
    case 'transferer': {
      if (!ch.members.has(target.id)) return util.fail(i, 'La personne doit être dans le salon.');
      const previousOwner = store.tempVoices[ch.id];
      store.tempVoices[ch.id] = target.id;
      db.save();
      await ch.permissionOverwrites.edit(target.id, { ManageChannels: true, MoveMembers: true, MuteMembers: true, Connect: true, ViewChannel: true });
      if (previousOwner !== target.id) await ch.permissionOverwrites.delete(previousOwner).catch(() => {});
      return util.ok(i, `${target} est maintenant propriétaire du salon.`);
    }
    default: return null;
  }
}

// Au démarrage : supprime les vocaux temporaires restés vides pendant que le bot était éteint.
async function cleanup(client) {
  const store = db.get();
  for (const id of Object.keys(store.tempVoices)) {
    const ch = client.channels.cache.get(id);
    if (!ch) delete store.tempVoices[id];
    else if (ch.members.size === 0) { await ch.delete('Vocal temporaire vide').catch(() => {}); delete store.tempVoices[id]; }
  }
  db.save();
}

module.exports = { name: 'tempvoice', commands: [{ data, execute }], events: { voiceStateUpdate: onVoice }, init: cleanup };
