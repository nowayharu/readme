process.env.DATA_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'botrp-'));

const test = require('node:test');
const assert = require('node:assert/strict');
const { createGuild } = require('./fake-discord');
const engine = require('../src/lib/structure');
const util = require('../src/lib/util');
const moderation = require('../src/features/moderation');

const snapshot = (ch) => [...ch.permissionOverwrites.cache.values()]
  .map((o) => `${o.id}:${o.allow.bitfield}/${o.deny.bitfield}`).sort().join('|');

function interaction(guild, channel) {
  const replies = [];
  return {
    replies,
    guild, channel, channelId: channel.id,
    user: { id: '1', toString: () => '<@1>' },
    options: { getString: () => null },
    deferred: false, replied: false,
    async deferReply() { this.deferred = true; },
    async editReply(p) { replies.push(p); },
    async reply(p) { this.replied = true; replies.push(p); },
  };
}

test('/lock puis /unlock restaure les permissions à l\'identique', async () => {
  const { guild } = createGuild();
  await engine.apply(guild, util.structure, {});
  const lock = moderation.commands.find((c) => c.data.name === 'lock').execute;
  const unlock = moderation.commands.find((c) => c.data.name === 'unlock').execute;

  for (const key of ['general', 'annonces', 'reglement', 'roles']) {
    const ch = util.channel(guild, key);
    const before = snapshot(ch);
    await lock(interaction(guild, ch));
    // (règlement/rôles sont déjà en lecture seule : le verrou n'y change rien, c'est normal)
    if (key === 'general') assert.notEqual(snapshot(ch), before, 'le verrou change les permissions');
    const membre = util.role(guild, 'membre');
    const ow = ch.permissionOverwrites.cache.get(membre.id);
    if (ow) assert.ok(ow.deny.has('SendMessages'), `${key} : citoyens bloqués`);
    await unlock(interaction(guild, ch));
    assert.equal(snapshot(ch), before, `${key} : permissions restaurées`);
  }
});

test('/unlock sur un salon jamais verrouillé ne touche à rien', async () => {
  const { guild } = createGuild();
  await engine.apply(guild, util.structure, {});
  const unlock = moderation.commands.find((c) => c.data.name === 'unlock').execute;
  const ch = util.channel(guild, 'annonces');
  const before = snapshot(ch);
  const i = interaction(guild, ch);
  await unlock(i);
  assert.equal(snapshot(ch), before);
  assert.match(JSON.stringify(i.replies[0].embeds[0].toJSON()), /pas été verrouillé/);
});
