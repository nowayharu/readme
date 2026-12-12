// Serveur Garry's Mod : panneau de connexion avec statut en direct, salons de statistiques, /serveur.
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const util = require('../lib/util');
const db = require('../lib/db');
const a2s = require('../lib/a2s');

const G = util.config.gmod;
const S = util.config.stats;

async function status() {
  if (!G.enabled) return { online: false, disabled: true };
  try {
    const info = await a2s.cachedInfo(G.host, G.port, 20000);
    return { online: true, ...info };
  } catch (error) {
    return { online: false, error: error.message };
  }
}

function statusEmbed(st) {
  const e = util.embed({ title: `🏙️ ${util.config.serverName}`, color: st.online ? util.COLORS.ok : util.COLORS.error });
  if (util.config.logoUrl) e.setThumbnail(util.config.logoUrl);
  if (st.online) {
    const pct = st.maxPlayers ? Math.round(((st.players - st.bots) / st.maxPlayers) * 100) : 0;
    const filled = Math.round(pct / 10);
    e.setDescription(`🟢 **En ligne** — ${st.name}`)
      .addFields(
        { name: '👥 Joueurs', value: `**${st.players - st.bots}/${st.maxPlayers}**\n${'🟩'.repeat(filled)}${'⬛'.repeat(10 - filled)}`, inline: true },
        { name: '🗺️ Map', value: `\`${st.map}\``, inline: true },
        { name: '📶 Ping bot', value: `${st.ping} ms`, inline: true },
        { name: '🔌 Connexion', value: `Console (touche ²) :\n\`\`\`connect ${G.displayAddress}\`\`\`` },
      );
  } else {
    e.setDescription(st.disabled ? 'Statut désactivé.' : '🔴 **Hors ligne** ou injoignable pour le moment.\nRedémarrage, mise à jour… Reviens dans quelques minutes !')
      .addFields({ name: '🔌 Adresse', value: `\`connect ${G.displayAddress}\`` });
  }
  e.addFields({ name: '​', value: `Mis à jour ${util.ts(Date.now(), 'R')}` });
  return e;
}

function buttons() {
  const row = new ActionRowBuilder();
  // Discord n'accepte que des liens http(s) dans les boutons : pas de steam:// direct.
  // joinUrl = une page de ton site qui redirige vers steam://connect/IP:PORT (optionnel).
  if (G.joinUrl) row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Rejoindre').setEmoji('🎮').setURL(G.joinUrl));
  if (G.collectionUrl) row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Collection Workshop').setEmoji('📦').setURL(G.collectionUrl));
  if (G.websiteUrl) row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Site / Boutique').setEmoji('🌐').setURL(G.websiteUrl));
  return row.components.length ? [row] : [];
}

async function buildPanel() {
  return { embeds: [statusEmbed(await status())], components: buttons() };
}

async function refreshPanel(client) {
  const saved = db.get().panels['Statut GMod'];
  if (!saved) return;
  const ch = client.channels.cache.get(saved.channelId);
  const msg = await ch?.messages.fetch(saved.messageId).catch(() => null);
  if (msg) await msg.edit(await buildPanel()).catch(() => {});
}

// Salons vocaux verrouillés utilisés comme compteurs. Discord limite à 2 renommages / 10 min par salon.
async function refreshStats(client) {
  if (!S.enabled) return;
  for (const guild of client.guilds.cache.values()) {
    if (process.env.GUILD_ID && guild.id !== process.env.GUILD_ID) continue;
    const members = util.channel(guild, S.membersChannel);
    const name = util.fill(S.membersFormat, { count: guild.memberCount });
    if (members && members.name !== name) await members.setName(name).catch(() => {});
    const players = util.channel(guild, S.playersChannel);
    if (players && G.enabled) {
      const st = await status();
      const pname = st.online ? util.fill(S.playersFormat, { players: st.players - st.bots, max: st.maxPlayers }) : S.offlineFormat;
      if (players.name !== pname) await players.setName(pname).catch(() => {});
    }
  }
}

const serveurCmd = new SlashCommandBuilder().setName('serveur').setDescription('Statut du serveur Garry\'s Mod et IP');
async function execServeur(i) {
  await i.deferReply();
  return i.editReply({ embeds: [statusEmbed(await status())], components: buttons() });
}

let lastOnline = null;
async function watchUptime(client) {
  if (!G.enabled) return;
  const st = await status();
  if (lastOnline !== null && st.online !== lastOnline) {
    const { log } = require('../lib/logger');
    for (const guild of client.guilds.cache.values()) {
      await log(guild, 'server', { title: st.online ? '🟢 Serveur GMod de nouveau en ligne' : '🔴 Serveur GMod hors ligne', description: st.online ? `${st.players}/${st.maxPlayers} joueurs — ${st.map}` : st.error, color: st.online ? util.COLORS.ok : util.COLORS.error });
    }
  }
  lastOnline = st.online;
}

module.exports = {
  name: 'gmod',
  commands: [{ data: serveurCmd, execute: execServeur }],
  panels: [{ name: 'Statut GMod', channel: G.statusChannel, enabled: G.enabled, build: buildPanel }],
  init(client) {
    const tick = () => Promise.all([refreshPanel(client), watchUptime(client)]).catch((e) => console.error('[gmod]', e));
    setInterval(tick, Math.max(G.refreshSeconds, 30) * 1000);
    tick();
    const stats = () => refreshStats(client).catch((e) => console.error('[stats]', e));
    setInterval(stats, Math.max(S.intervalMinutes, 5) * 60000);
    stats();
  },
  status,
};
