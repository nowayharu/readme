process.env.DATA_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'botrp-'));

const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const util = require('../src/lib/util');
const a2s = require('../src/lib/a2s');
const { levelFromXp, xpForNext } = require('../src/features/levels');
const automod = require('../src/features/automod');

test('durées', () => {
  assert.equal(util.parseDuration('10m'), 600000);
  assert.equal(util.parseDuration('2h'), 7200000);
  assert.equal(util.parseDuration('1j'), 86400000);
  assert.equal(util.parseDuration('1h30m'), 5400000);
  assert.equal(util.parseDuration('1sem'), 604800000);
  assert.equal(util.parseDuration('1,5h'), 5400000);
  assert.equal(util.parseDuration('abc'), null);
  assert.equal(util.parseDuration('10 minutes'), null);
  assert.equal(util.formatDuration(5400000), '1h 30min');
});

test('normalisation des noms', () => {
  assert.equal(util.normalize('💬・Général'), 'general');
  assert.equal(util.normalize('📁・logs-modération'), 'logs moderation');
  assert.equal(util.normalize('🛡️ Administrateur'), 'administrateur');
});

test('niveaux', () => {
  assert.deepEqual(levelFromXp(0), { level: 0, current: 0, needed: 100 });
  assert.equal(levelFromXp(xpForNext(0)).level, 1);
  assert.equal(levelFromXp(xpForNext(0) + xpForNext(1) - 1).level, 1);
});

test('automod', () => {
  const msg = (content, mentions = 0) => ({
    content,
    guild: { channels: { cache: { find: () => null, get: () => null } } },
    channelId: '1',
    mentions: { users: { size: mentions }, roles: { size: 0 } },
  });
  assert.equal(automod.check(msg('rejoins discord.gg/abcdef')), 'Invitation Discord');
  assert.equal(automod.check(msg('https://discord.com/invite/xyz')), 'Invitation Discord');
  assert.equal(automod.check(msg('salut', 9)), 'Mentions de masse');
  assert.equal(automod.check(msg('POURQUOI PERSONNE NE ME REPOND SUR CE SERVEUR')), 'Abus de majuscules');
  assert.equal(automod.check(msg('Bonjour tout le monde, bonne soirée !')), null);
});

// Faux serveur Garry's Mod qui exige le "challenge" comme les serveurs Source récents.
function fakeSourceServer() {
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    const challenge = Buffer.from([1, 2, 3, 4]);
    sock.on('message', (msg, rinfo) => {
      const base = Buffer.concat([Buffer.from([0xff, 0xff, 0xff, 0xff]), Buffer.from('TSource Engine Query\0', 'latin1')]);
      if (msg.length === base.length) {
        sock.send(Buffer.concat([Buffer.from([0xff, 0xff, 0xff, 0xff, 0x41]), challenge]), rinfo.port, rinfo.address);
        return;
      }
      assert.deepEqual(msg.subarray(base.length), challenge);
      const str = (s) => Buffer.from(`${s}\0`, 'utf8');
      const tail = Buffer.alloc(9);
      tail.writeUInt16LE(4000, 0); // appid GMod
      tail.writeUInt8(37, 2); // joueurs
      tail.writeUInt8(64, 3); // max
      tail.writeUInt8(2, 4); // bots
      tail.write('d', 5); tail.write('l', 6); tail.writeUInt8(0, 7); tail.writeUInt8(1, 8);
      const reply = Buffer.concat([Buffer.from([0xff, 0xff, 0xff, 0xff, 0x49, 17]), str('Ville RP | DarkRP'), str('rp_downtown_v4c'), str('garrysmod'), str('DarkRP'), tail, str('2024.10.29')]);
      sock.send(reply, rinfo.port, rinfo.address);
    });
    sock.bind(0, '127.0.0.1', () => resolve(sock));
  });
}

test('requête A2S (statut serveur GMod) avec challenge', async () => {
  const server = await fakeSourceServer();
  try {
    const info = await a2s.queryInfo('127.0.0.1', server.address().port, 2000);
    assert.equal(info.name, 'Ville RP | DarkRP');
    assert.equal(info.map, 'rp_downtown_v4c');
    assert.equal(info.players, 37);
    assert.equal(info.maxPlayers, 64);
    assert.equal(info.bots, 2);
    assert.equal(info.vac, true);
    assert.equal(info.version, '2024.10.29');
  } finally {
    server.close();
  }
});

test('requête A2S : délai dépassé si le serveur est éteint', async () => {
  const sock = dgram.createSocket('udp4');
  await new Promise((r) => sock.bind(0, '127.0.0.1', r));
  const port = sock.address().port;
  sock.close();
  await assert.rejects(a2s.queryInfo('127.0.0.1', port, 500));
});
