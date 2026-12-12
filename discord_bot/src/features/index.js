// Ordre important : l'automod passe avant les niveaux, l'accueil avant les logs.
module.exports = [
  require('./setup'),
  require('./automod'),
  require('./welcome'),
  require('./tickets'),
  require('./whitelist'),
  require('./moderation'),
  require('./levels'),
  require('./community'),
  require('./gmod'),
  require('./tempvoice'),
  require('./logs'),
  require('./utility'),
];
