// Vérifie config.json et structure.json SANS se connecter à Discord : npm run check
const util = require('./lib/util');
const { validate } = require('./lib/structure');
const features = require('./features');

let errors = 0;
const err = (m) => { errors++; console.log(`❌ ${m}`); };

const { errors: structErrors } = validate(util.structure);
structErrors.forEach(err);

const channelKeys = new Set(util.channelSpecs().keys());
const roleKeys = new Set(util.roleSpecs().keys());
const c = util.config;

const chRefs = {
  'verification.channel': c.verification.channel,
  'welcome.channel': c.welcome.channel,
  'whitelist.panelChannel': c.whitelist.panelChannel,
  'whitelist.reviewChannel': c.whitelist.reviewChannel,
  'tickets.panelChannel': c.tickets.panelChannel,
  'tickets.categoryKey': c.tickets.categoryKey,
  'tickets.transcriptChannel': c.tickets.transcriptChannel,
  'levels.announceChannel': c.levels.announceChannel,
  'selfRoles.channel': c.selfRoles.channel,
  'suggestions.channel': c.suggestions.channel,
  'tempVoice.triggerChannel': c.tempVoice.triggerChannel,
  'tempVoice.categoryKey': c.tempVoice.categoryKey,
  'stats.membersChannel': c.stats.membersChannel,
  'stats.playersChannel': c.stats.playersChannel,
  'gmod.statusChannel': c.gmod.statusChannel,
  'giveaways.channel': c.giveaways.channel,
  ...Object.fromEntries(Object.entries(c.logs).map(([k, v]) => [`logs.${k}`, v])),
  ...Object.fromEntries((c.levels.ignoredChannels || []).map((v, n) => [`levels.ignoredChannels[${n}]`, v])),
  ...Object.fromEntries((c.automod.allowedLinkChannels || []).map((v, n) => [`automod.allowedLinkChannels[${n}]`, v])),
};
for (const [where, key] of Object.entries(chRefs)) if (key && !channelKeys.has(key)) err(`config.${where} : salon « ${key} » absent de structure.json`);

const roleRefs = [
  ...c.staffRoleKeys.map((k) => ['staffRoleKeys', k]),
  ['staffSyncRoleKey', c.staffSyncRoleKey],
  ['verification.roleKey', c.verification.roleKey],
  ['whitelist.roleKey', c.whitelist.roleKey],
  ...(c.whitelist.removeRoleKeys || []).map((k) => ['whitelist.removeRoleKeys', k]),
  ...c.tickets.types.flatMap((t) => (t.roleKeys || []).map((k) => [`tickets.types.${t.id}`, k])),
  ...Object.values(c.levels.rewards || {}).map((k) => ['levels.rewards', k]),
  ...c.automod.exemptRoleKeys.map((k) => ['automod.exemptRoleKeys', k]),
  ...c.selfRoles.roles.map((r) => ['selfRoles', r.roleKey]),
  ['giveaways.pingRoleKey', c.giveaways.pingRoleKey],
  ...Object.values(c.announcements.pingRoles).map((k) => ['announcements.pingRoles', k]),
];
for (const [where, key] of roleRefs) if (key && !roleKeys.has(key)) err(`config.${where} : rôle « ${key} » absent de structure.json`);

// Limites Discord sur les composants
if (c.whitelist.questions.length > 5) err('whitelist.questions : 5 questions maximum (limite des formulaires Discord)');
for (const q of c.whitelist.questions) if ((q.min || 0) > (q.max || 4000)) err(`whitelist.questions.${q.id} : min > max`);
if (c.tickets.types.length > 25) err('tickets.types : 25 types maximum');
if (c.selfRoles.roles.length > 25) err('selfRoles.roles : 25 rôles maximum');
if (!/^#?[0-9a-f]{6}$/i.test(c.color)) err(`color : « ${c.color} » n'est pas une couleur hexadécimale`);

// Les commandes doivent toutes être valides pour Discord (toJSON lève une erreur sinon)
const names = new Set();
let count = 0;
for (const f of features) {
  for (const cmd of f.commands || []) {
    try {
      const json = cmd.data.toJSON();
      if (names.has(json.name)) err(`Commande en double : /${json.name}`);
      names.add(json.name);
      count++;
    } catch (e) { err(`Commande invalide dans ${f.name} : ${e.message}`); }
  }
}
if (count > 100) err('Discord limite à 100 commandes slash');

if (errors) {
  console.log(`\n${errors} erreur(s).`);
  process.exit(1);
}
console.log(`✅ Configuration valide : ${roleKeys.size} rôles, ${channelKeys.size} salons/catégories, ${count} commandes.`);
