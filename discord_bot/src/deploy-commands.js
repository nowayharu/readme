// Enregistre les commandes slash sur ton serveur (instantané, contrairement aux commandes globales).
// À relancer après chaque ajout/modification de commande : npm run deploy
require('dotenv').config({ quiet: true });
const { REST, Routes } = require('discord.js');
const features = require('./features');

const { DISCORD_TOKEN, CLIENT_ID, GUILD_ID } = process.env;
if (!DISCORD_TOKEN || !CLIENT_ID || !GUILD_ID) {
  console.error('❌ Il faut DISCORD_TOKEN, CLIENT_ID et GUILD_ID dans le fichier .env');
  process.exit(1);
}

const body = features.flatMap((f) => (f.commands || []).map((c) => c.data.toJSON()));
const rest = new REST().setToken(DISCORD_TOKEN);

(async () => {
  try {
    const res = await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body });
    console.log(`✅ ${res.length} commandes enregistrées : ${res.map((c) => `/${c.name}`).join(' ')}`);
  } catch (err) {
    console.error('❌ Échec de l\'enregistrement :', err.message);
    process.exit(1);
  }
})();
