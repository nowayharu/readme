// Les panneaux et formulaires doivent respecter les limites de Discord (longueurs, nombre d'options…).
process.env.DATA_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'botrp-'));

const test = require('node:test');
const assert = require('node:assert/strict');
const { createGuild } = require('./fake-discord');
const engine = require('../src/lib/structure');
const util = require('../src/lib/util');
const features = require('../src/features');

const toJSON = (x) => (typeof x?.toJSON === 'function' ? x.toJSON() : x);

function checkPayload(name, payload) {
  for (const e of payload.embeds || []) {
    const j = toJSON(e);
    assert.ok(!j.title || j.title.length <= 256, `${name} : titre trop long`);
    assert.ok(!j.description || j.description.length <= 4096, `${name} : description trop longue (${j.description?.length})`);
    for (const f of j.fields || []) assert.ok(f.value.length <= 1024 && f.name.length <= 256, `${name} : champ trop long`);
    assert.ok((j.fields || []).length <= 25, `${name} : trop de champs`);
  }
  for (const row of payload.components || []) toJSON(row); // les builders lèvent une erreur si c'est invalide
}

test('tous les panneaux se construisent et respectent les limites Discord', async () => {
  const { guild } = createGuild();
  await engine.apply(guild, util.structure, {});
  const panels = features.flatMap((f) => f.panels || []);
  assert.ok(panels.length >= 5);
  for (const p of panels) {
    assert.ok(util.channel(guild, p.channel), `${p.name} : salon ${p.channel}`);
    checkPayload(p.name, await p.build(guild));
  }
});

test('formulaires whitelist et tickets valides', async () => {
  const { guild } = createGuild();
  await engine.apply(guild, util.structure, {});
  const shown = [];
  const fakeInteraction = (extra) => ({
    guild,
    user: { id: '42', createdTimestamp: Date.now() - 365 * 864e5, username: 'joueur' },
    member: { roles: { cache: new Map() } },
    showModal: async (m) => shown.push(m.toJSON()),
    reply: async (p) => { throw new Error(`réponse inattendue : ${JSON.stringify(p.embeds?.[0]?.toJSON?.().description)}`); },
    message: { edit: async () => {} },
    ...extra,
  });

  const wl = features.find((f) => f.name === 'whitelist');
  await wl.buttons.wl(fakeInteraction({ customId: 'wl:apply' }));
  const tickets = features.find((f) => f.name === 'tickets');
  for (const t of util.config.tickets.types) {
    await tickets.selects.ticket(fakeInteraction({ customId: 'ticket:open', values: [t.id] }));
  }
  assert.equal(shown.length, 1 + util.config.tickets.types.length);
  for (const m of shown) {
    assert.ok(m.title.length <= 45, `titre de formulaire trop long : ${m.title}`);
    assert.ok(m.components.length <= 5);
    for (const c of m.components) assert.ok(c.label.length <= 45, `libellé trop long : ${c.label}`);
  }
});

test('commandes : noms et options conformes', () => {
  for (const f of features) {
    for (const c of f.commands || []) {
      const j = c.data.toJSON();
      assert.match(j.name, /^[a-z0-9_-]{1,32}$/, j.name);
      assert.ok(j.description.length <= 100);
    }
  }
});
