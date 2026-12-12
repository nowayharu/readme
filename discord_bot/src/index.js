require('dotenv').config({ quiet: true });
const { Client, GatewayIntentBits, Partials, Events, ActivityType } = require('discord.js');
const util = require('./lib/util');
const db = require('./lib/db');
const features = require('./features');

if (!process.env.DISCORD_TOKEN) {
  console.error('❌ DISCORD_TOKEN manquant : copie .env.example en .env et remplis-le.');
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,        // privilégié : à activer dans le portail développeur
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,      // privilégié : à activer dans le portail développeur
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildModeration,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.GuildMember],
});
client.features = features;

// --- Index des commandes et composants -------------------------------------
const commands = new Map();
const handlers = { button: new Map(), select: new Map(), modal: new Map() };
for (const f of features) {
  for (const c of f.commands || []) commands.set(c.data.name, c);
  for (const [prefix, fn] of Object.entries(f.buttons || {})) handlers.button.set(prefix, fn);
  for (const [prefix, fn] of Object.entries(f.selects || {})) handlers.select.set(prefix, fn);
  for (const [prefix, fn] of Object.entries(f.modals || {})) handlers.modal.set(prefix, fn);
}

// --- Événements : chaque module reçoit (client, ...args) -------------------
const events = new Map();
for (const f of features) {
  for (const [name, fn] of Object.entries(f.events || {})) {
    if (!events.has(name)) events.set(name, []);
    events.get(name).push({ fn, feature: f.name });
  }
}
const guildId = process.env.GUILD_ID;
for (const [name, list] of events) {
  client.on(name, async (...args) => {
    // Bot mono-serveur : on ignore les autres serveurs où il aurait été invité.
    const first = args[0]?.first?.() ?? args[0]; // messageDeleteBulk reçoit une Collection
    const g = first?.guild || first?.message?.guild;
    if (guildId && g && g.id !== guildId) return;
    for (const { fn, feature } of list) {
      try { await fn(client, ...args); }
      catch (err) { console.error(`[${feature}:${name}]`, err); }
    }
  });
}

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.inGuild() || (guildId && interaction.guildId !== guildId)) return;
  try {
    if (interaction.isChatInputCommand()) {
      const cmd = commands.get(interaction.commandName);
      if (cmd) await cmd.execute(interaction);
      return;
    }
    const prefix = interaction.customId?.split(':')[0];
    let fn;
    if (interaction.isButton()) fn = handlers.button.get(prefix);
    else if (interaction.isStringSelectMenu()) fn = handlers.select.get(prefix);
    else if (interaction.isModalSubmit()) fn = handlers.modal.get(prefix);
    if (fn) await fn(interaction);
  } catch (err) {
    console.error(`[interaction ${interaction.commandName || interaction.customId}]`, err);
    const msg = `❌ Une erreur est survenue : ${util.truncate(err.message, 300)}`;
    if (interaction.deferred || interaction.replied) await interaction.followUp({ content: msg, flags: 64 }).catch(() => {});
    else if (interaction.isRepliable()) await interaction.reply({ content: msg, flags: 64 }).catch(() => {});
  }
});

client.once(Events.ClientReady, async () => {
  console.log(`✅ Connecté en tant que ${client.user.tag} sur ${client.guilds.cache.size} serveur(s)`);
  const guild = guildId ? client.guilds.cache.get(guildId) : client.guilds.cache.first();
  if (!guild) console.warn('⚠️ Le bot n\'est sur aucun serveur (ou GUILD_ID incorrect). Invite-le avec le lien du README.');
  else await guild.members.fetch().catch((e) => console.warn('⚠️ Impossible de charger les membres (intent Server Members ?) :', e.message));
  client.user.setActivity(util.config.serverName, { type: ActivityType.Watching });
  for (const f of features) {
    if (!f.init) continue;
    try { await f.init(client); } catch (err) { console.error(`[init ${f.name}]`, err); }
  }
});

process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));
db.get(); // charge la base tout de suite (et la crée si besoin)
client.login(process.env.DISCORD_TOKEN).catch((err) => {
  const hints = {
    TokenInvalid: 'le token est invalide : régénère-le dans le portail développeur (Bot → Reset Token).',
    DisallowedIntents: 'active « Server Members Intent » et « Message Content Intent » dans le portail développeur (onglet Bot).',
  };
  console.error(`❌ Connexion impossible : ${hints[err.code] || err.message}`);
  process.exit(1);
});
