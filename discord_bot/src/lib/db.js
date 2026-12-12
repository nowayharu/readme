// Petit stockage JSON sur disque : zéro dépendance native, lisible à la main,
// et largement suffisant pour un serveur communautaire (quelques milliers de membres).
// Les écritures sont regroupées (debounce) puis faites de façon atomique (fichier temporaire + rename)
// pour ne jamais corrompre la base si le bot est coupé en plein milieu.
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', '..', 'data');
const FILE = path.join(DATA_DIR, 'db.json');

const DEFAULTS = {
  ids: { roles: {}, channels: {} },   // key -> id Discord (rempli par /setup)
  panels: {},                          // nom du panneau -> { channelId, messageId }
  warns: {},                           // userId -> [{ id, reason, modId, at }]
  warnSeq: 0,
  levels: {},                          // userId -> { xp, level, lastMsgAt, messages, voiceMinutes }
  tickets: {},                         // channelId -> { id, ownerId, type, openedAt, claimedBy, members[] }
  ticketSeq: 0,
  applications: {},                    // userId -> { status, lastAt, messageId, answers }
  suggestions: {},                     // messageId -> { authorId, up[], down[], status }
  suggestionSeq: 0,
  giveaways: {},                       // messageId -> { channelId, prize, winners, endsAt, hostId, entrants[], ended, winnerIds[] }
  tempVoices: {},                      // channelId -> ownerId
  modCases: [],                        // historique des sanctions
};

let data = null;
let timer = null;

function load() {
  if (data) return data;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(FILE)) {
    try {
      data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    } catch (err) {
      // Base illisible : on la met de côté plutôt que de l'écraser.
      const broken = `${FILE}.corrompu-${Date.now()}`;
      fs.renameSync(FILE, broken);
      console.error(`[db] db.json illisible, sauvegardé sous ${broken}`, err);
      data = {};
    }
  } else {
    data = {};
  }
  // Ajoute les champs manquants (mises à jour du bot) sans toucher aux données existantes.
  for (const [k, v] of Object.entries(DEFAULTS)) {
    if (data[k] === undefined) data[k] = structuredClone(v);
  }
  return data;
}

function flush() {
  if (!data) return;
  clearTimeout(timer);
  timer = null;
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, FILE);
}

function save() {
  if (timer) return;
  timer = setTimeout(flush, 1500);
}

process.on('exit', flush);
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { flush(); process.exit(0); });
}

module.exports = {
  get: () => load(),
  save,
  flush,
  DATA_DIR,
};
