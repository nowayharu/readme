// Requête Source Engine (A2S_INFO) : ce que Garry's Mod répond quand le navigateur
// de serveurs Steam lui demande son statut. Aucune dépendance, juste de l'UDP.
// Doc : https://developer.valvesoftware.com/wiki/Server_queries
const dgram = require('node:dgram');

const HEADER = Buffer.from([0xff, 0xff, 0xff, 0xff]);
const INFO_REQUEST = Buffer.concat([HEADER, Buffer.from('TSource Engine Query\0', 'latin1')]);

function readString(buf, offset) {
  const end = buf.indexOf(0, offset);
  const stop = end === -1 ? buf.length : end;
  return [buf.toString('utf8', offset, stop), stop + 1];
}

function parseInfo(buf) {
  // buf commence après les 4 octets 0xFF et l'octet d'en-tête 'I' (0x49)
  let o = 0;
  const protocol = buf.readUInt8(o++);
  let name, map, folder, game;
  [name, o] = readString(buf, o);
  [map, o] = readString(buf, o);
  [folder, o] = readString(buf, o);
  [game, o] = readString(buf, o);
  const appId = buf.readUInt16LE(o); o += 2;
  const players = buf.readUInt8(o++);
  const maxPlayers = buf.readUInt8(o++);
  const bots = buf.readUInt8(o++);
  const serverType = String.fromCharCode(buf.readUInt8(o++));
  const environment = String.fromCharCode(buf.readUInt8(o++));
  const visibility = buf.readUInt8(o++);
  const vac = buf.readUInt8(o++);
  let version = '';
  if (o < buf.length) [version, o] = readString(buf, o);
  return { protocol, name, map, folder, game, appId, players, maxPlayers, bots, serverType, environment, password: visibility === 1, vac: vac === 1, version };
}

/**
 * Interroge un serveur Source. Gère le "challenge" ajouté par Valve fin 2020
 * (le serveur répond d'abord 'A' + 4 octets qu'il faut renvoyer).
 */
function queryInfo(host, port = 27015, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const started = Date.now();
    const done = (err, res) => {
      clearTimeout(timer);
      socket.close();
      err ? reject(err) : resolve(res);
    };
    const timer = setTimeout(() => done(new Error('Délai dépassé : le serveur ne répond pas')), timeoutMs);

    socket.on('error', (err) => done(err));
    socket.on('message', (msg) => {
      if (msg.length < 5 || msg.readInt32LE(0) !== -1) return; // on ignore les paquets fragmentés/inconnus
      const type = msg.readUInt8(4);
      if (type === 0x41) { // 'A' = challenge
        socket.send(Buffer.concat([INFO_REQUEST, msg.subarray(5, 9)]), port, host);
        return;
      }
      if (type === 0x49) { // 'I' = réponse info
        try {
          const info = parseInfo(msg.subarray(5));
          info.ping = Date.now() - started;
          done(null, info);
        } catch (err) {
          done(err);
        }
      }
    });
    socket.send(INFO_REQUEST, port, host);
  });
}

// Petit cache pour éviter de spammer le serveur quand plusieurs fonctions demandent le statut.
let cache = { at: 0, value: null, error: null };
async function cachedInfo(host, port, maxAgeMs = 30000) {
  if (Date.now() - cache.at < maxAgeMs) {
    if (cache.error) throw cache.error;
    return cache.value;
  }
  try {
    const value = await queryInfo(host, port);
    cache = { at: Date.now(), value, error: null };
    return value;
  } catch (error) {
    cache = { at: Date.now(), value: null, error };
    throw error;
  }
}

module.exports = { queryInfo, cachedInfo, parseInfo };
