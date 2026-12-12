// Faux Discord pour les tests : de VRAIS objets discord.js (Client, Guild, Role, Channel…)
// branchés sur une fausse API REST qui garde l'état en mémoire. On teste ainsi le vrai code
// du bot (payloads envoyés, mise à jour du cache) sans token ni réseau.
const { Client, GatewayIntentBits, PermissionFlagsBits } = require('discord.js');

let nextId = 100000000000000000n;
const snowflake = () => String(nextId++);

class FakeApi {
  constructor(guildId, botId) {
    this.guildId = guildId;
    this.botId = botId;
    this.roles = new Map();
    this.channels = new Map();
    this.calls = [];
  }

  role(data) {
    const r = { id: snowflake(), name: 'new role', color: 0, colors: { primary_color: 0, secondary_color: null, tertiary_color: null }, hoist: false, position: 1, permissions: '0', managed: false, mentionable: false, flags: 0, ...data };
    this.roles.set(r.id, r);
    return r;
  }

  channel(data) {
    const c = { id: snowflake(), guild_id: this.guildId, type: 0, name: 'salon', position: this.channels.size, parent_id: null, permission_overwrites: [], nsfw: false, ...data };
    this.channels.set(c.id, c);
    return c;
  }

  patchRole(r, body) {
    for (const [k, v] of Object.entries(body)) if (v !== undefined) r[k] = v;
    if (body.colors) r.color = body.colors.primary_color;
    this.gateway(r);
    return r;
  }

  // Ce que Discord enverrait par la passerelle (GUILD_ROLE_UPDATE) pour tenir le cache à jour.
  gateway(r) {
    if (this.client) this.client.actions.GuildRoleUpdate.handle({ guild_id: this.guildId, role: { ...r } });
  }

  async handle(method, route, opts = {}) {
    // Comme sur le réseau : le corps est sérialisé en JSON (les BitField deviennent des chaînes).
    const body = opts.body === undefined ? undefined : JSON.parse(JSON.stringify(opts.body));
    this.calls.push({ method, route, body });
    const g = this.guildId;
    let m;
    if (method === 'get' && route === `/guilds/${g}/roles`) return [...this.roles.values()];
    if (method === 'get' && route === `/guilds/${g}/channels`) return [...this.channels.values()];
    if (method === 'get' && route === `/guilds/${g}/members/${this.botId}`) return this.botMember;
    if (method === 'post' && route === `/guilds/${g}/roles`) {
      const r = this.role({ position: 1 });
      // Comme Discord : un nouveau rôle arrive en position 1 et pousse les autres vers le haut.
      for (const other of this.roles.values()) {
        if (other !== r && other.position >= 1 && other.id !== g) { other.position++; this.gateway(other); }
      }
      for (const [k, v] of Object.entries({ ...body, permissions: body.permissions ?? '0' })) if (v !== undefined) r[k] = v;
      if (body.colors) r.color = body.colors.primary_color;
      return r;
    }
    if (method === 'patch' && route === `/guilds/${g}/roles`) {
      for (const { id, position } of body) this.roles.get(id).position = position;
      for (const r of this.roles.values()) this.gateway(r);
      return [...this.roles.values()];
    }
    if ((m = route.match(/^\/guilds\/\d+\/roles\/(\d+)$/))) {
      const r = this.roles.get(m[1]);
      if (!r) throw Object.assign(new Error('Unknown Role'), { status: 404 });
      if (method === 'patch') return this.patchRole(r, body);
      if (method === 'delete') { this.roles.delete(m[1]); return undefined; }
    }
    if (method === 'post' && route === `/guilds/${g}/channels`) {
      if (body.type === 5 && !this.features.includes('COMMUNITY')) {
        throw Object.assign(new Error('Invalid Form Body: type'), { status: 400 });
      }
      const clean = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined));
      return this.channel({ ...clean, permission_overwrites: body.permission_overwrites || [] });
    }
    if (method === 'patch' && route === `/guilds/${g}/channels`) {
      for (const p of body) {
        const c = this.channels.get(p.id);
        if (p.position !== undefined) c.position = p.position;
        if (p.parent_id !== undefined) c.parent_id = p.parent_id;
      }
      return undefined;
    }
    if ((m = route.match(/^\/channels\/(\d+)\/permissions\/(\d+)$/))) {
      const c = this.channels.get(m[1]);
      c.permission_overwrites = c.permission_overwrites.filter((o) => o.id !== m[2]);
      if (method === 'put') c.permission_overwrites.push({ id: m[2], type: body.type, allow: String(body.allow), deny: String(body.deny) });
      // Discord renverrait CHANNEL_UPDATE par la passerelle
      this.client.actions.ChannelUpdate.handle({ ...c, permission_overwrites: c.permission_overwrites.map((o) => ({ ...o })) });
      return undefined;
    }
    if ((m = route.match(/^\/channels\/(\d+)\/messages$/)) && method === 'post') {
      return { id: snowflake(), channel_id: m[1], content: body.content || '', author: this.botMember.user, embeds: body.embeds || [], attachments: [], timestamp: new Date().toISOString(), type: 0, mentions: [], mention_roles: [], pinned: false, tts: false, mention_everyone: false };
    }
    if ((m = route.match(/^\/channels\/(\d+)$/))) {
      const c = this.channels.get(m[1]);
      if (!c) throw Object.assign(new Error('Unknown Channel'), { status: 404 });
      if (method === 'patch') {
        for (const [k, v] of Object.entries(body)) if (v !== undefined && k !== 'lock_permissions') c[k] = v;
        return c;
      }
      if (method === 'delete') { this.channels.delete(m[1]); return c; }
    }
    throw new Error(`Route non simulée : ${method.toUpperCase()} ${route}`);
  }
}

/**
 * Crée un serveur factice. `setup(api)` peut pré-remplir rôles et salons (format API Discord).
 * Retourne { client, guild, api }.
 */
function createGuild(setup = () => {}, { features = [] } = {}) {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  const guildId = snowflake();
  const botId = snowflake();
  const api = new FakeApi(guildId, botId);
  api.features = features;

  api.roles.set(guildId, { id: guildId, name: '@everyone', color: 0, colors: { primary_color: 0, secondary_color: null, tertiary_color: null }, hoist: false, position: 0, permissions: String(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages), managed: false, mentionable: false, flags: 0 });
  const botRole = api.role({ name: 'MonBot', position: 50, managed: true, permissions: String(PermissionFlagsBits.Administrator), tags: { bot_id: botId } });
  setup(api);
  api.botMember = { user: { id: botId, username: 'bot', discriminator: '0', bot: true }, roles: [botRole.id], joined_at: new Date().toISOString(), deaf: false, mute: false };

  client.rest = {
    get: (r, o) => api.handle('get', r, o),
    post: (r, o) => api.handle('post', r, o),
    patch: (r, o) => api.handle('patch', r, o),
    put: (r, o) => api.handle('put', r, o),
    delete: (r, o) => api.handle('delete', r, o),
  };
  // Simule l'utilisateur connecté (normalement fourni par l'événement READY)
  const { ClientUser } = require('discord.js');
  client.user = new ClientUser(client, { id: botId, username: 'bot', discriminator: '0', bot: true });

  const guild = client.guilds._add({
    id: guildId, name: 'Serveur de test', owner_id: snowflake(), features, unavailable: false,
    roles: [...api.roles.values()], channels: [...api.channels.values()], members: [api.botMember],
    emojis: [], stickers: [], member_count: 1,
  });
  api.client = client;
  return { client, guild, api };
}

module.exports = { createGuild, snowflake };
