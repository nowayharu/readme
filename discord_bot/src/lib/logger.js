const { config, channel, embed } = require('./util');

/**
 * Envoie un embed dans un salon de logs.
 * @param {'moderation'|'messages'|'members'|'voice'|'tickets'|'server'} kind
 */
async function log(guild, kind, embedOrOptions, extra = {}) {
  const key = config.logs?.[kind];
  const ch = channel(guild, key);
  if (!ch || !ch.isTextBased()) return null;
  const e = embedOrOptions?.data ? embedOrOptions : embed(embedOrOptions);
  try {
    return await ch.send({ embeds: [e], allowedMentions: { parse: [] }, ...extra });
  } catch (err) {
    console.warn(`[logs] impossible d'écrire dans #${ch.name} : ${err.message}`);
    return null;
  }
}

module.exports = { log };
