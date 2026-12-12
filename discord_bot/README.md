# Bot Discord RP — tout-en-un pour serveur Garry's Mod / DarkRP

Un seul bot qui **construit le serveur** (salons, rôles, permissions) et qui fait tourner **tous les systèmes** d'un Discord RP :

| Système | Ce que ça fait |
|---|---|
| 🏗️ **Construction du serveur** | `/setup` applique `config/structure.json` sur ton serveur **existant**. Il reprend les salons déjà là (même avec un nom différent), crée ce qui manque et peut supprimer le reste. Aperçu avant modification, sauvegarde automatique, export et import JSON pour copier un serveur. |
| 📜 **Règlement + vérification** | Règlement mis en forme et bouton « J'accepte ». Tant qu'il n'est pas validé, on ne voit que le règlement et l'accueil. |
| 👋 **Accueil** | Message de bienvenue, message de départ, MP d'accueil, rôle Bots automatique. |
| 📝 **Whitelist** | Formulaire de candidature (5 questions configurables). La candidature arrive dans un salon staff avec les boutons Accepter / Refuser et un fil de discussion. Le joueur reçoit la réponse en MP, avec un délai avant de pouvoir repostuler. |
| 🎫 **Tickets** | Menu à 7 types (aide, plainte, contestation, remboursement, boutique, partenariat, recrutement). Chaque type est visible par ses propres rôles. Bouton « Prendre en charge », fermeture, et transcript HTML envoyé en logs et au joueur. |
| 🛡️ **Modération** | `/warn` avec sanctions automatiques par paliers, `/mute`, `/kick`, `/ban`, `/unban`, `/clear`, `/lock`, `/slowmode`, casier par membre. |
| 🤖 **Automod** | Invitations Discord, liens, mentions de masse, majuscules, mots interdits, anti-spam avec mute automatique. |
| 📈 **Niveaux** | XP pour les messages et le temps en vocal, rôles de récompense (niv. 5/10/20/35/50), `/rang`, `/classement`. |
| 🎮 **Serveur GMod** | Panneau « Connexion » avec le statut en direct (joueurs, map), salons compteurs, `/serveur`, alerte quand le serveur tombe. |
| 🔊 **Vocaux temporaires** | Rejoindre « ➕ Créer ton vocal » crée un salon perso, géré avec `/vocal`, supprimé quand il se vide. |
| 💡 **Suggestions** | `/suggestion`, votes 👍/👎, fil de débat, validation ou refus par le staff avec MP à l'auteur. |
| 📢 **Annonces** | `/annonce` (formulaire, image, ping des rôles de notification), `/sondage` (sondage natif Discord), `/dire`. |
| 🎁 **Giveaways** | `/giveaway lancer / terminer / reroll`, bouton de participation, rôle requis possible. |
| 🎭 **Rôles de notification** | Menu pour choisir ses notifications (annonces, events, mises à jour, giveaways, recrutements). |
| 📁 **Logs** | Messages supprimés ou modifiés, arrivées et départs, rôles, pseudos, vocal, sanctions, tickets, serveur. |

> **Copier Shibuya ?** Pour la structure, voir **[GUIDE_MODELE_SERVEUR.md](GUIDE_MODELE_SERVEUR.md)** (option 1, avec les modèles Discord). Pour les systèmes, c'est ce bot. Pour coller au plus près de Shibuya, voir la section [Adapter à Shibuya](#6-adapter-à-shibuya) plus bas.

---

## 1. Prérequis

- [Node.js](https://nodejs.org) **18.17 ou plus** (20 ou 22 recommandé).
- Une machine allumée en permanence : VPS, le serveur qui héberge déjà GMod, un hébergeur de bots… Un PC perso marche aussi pour tester.

## 2. Créer le bot sur Discord

1. Aller sur <https://discord.com/developers/applications> → **New Application** → donner un nom.
2. **General Information** : copier l'**Application ID**. C'est le `CLIENT_ID`.
3. Onglet **Bot** :
   - **Reset Token**, puis copier le token. C'est le `DISCORD_TOKEN` (à ne jamais partager).
   - Activer **Server Members Intent** et **Message Content Intent** (obligatoire).
4. Onglet **OAuth2 → URL Generator** : cocher `bot` et `applications.commands`, puis la permission **Administrator**. Ouvrir l'URL générée et inviter le bot sur ton serveur.
5. Dans Discord, **Paramètres du serveur → Rôles** : glisser le rôle du bot **tout en haut**. Sinon il ne pourra pas gérer les rôles placés au-dessus de lui.
6. Récupérer l'ID du serveur. Activer d'abord *Paramètres utilisateur → Avancés → Mode développeur*, puis clic droit sur le serveur → **Copier l'identifiant**. C'est le `GUILD_ID`.

## 3. Installer et lancer

```bash
cd discord_bot
npm install
cp .env.example .env      # puis remplir DISCORD_TOKEN, CLIENT_ID, GUILD_ID
npm run check             # vérifie la config sans se connecter
npm run deploy            # enregistre les commandes /… sur ton serveur
npm start
```

Pour le laisser tourner en permanence sur un VPS :

```bash
npm install -g pm2
pm2 start src/index.js --name bot-rp
pm2 save && pm2 startup
```

## 4. Construire le serveur (dans Discord)

1. `/setup verifier` : diagnostic des permissions du bot, de la place de son rôle et de la config.
2. `/setup apercu` : liste de tout ce qui sera créé et renommé. **Rien n'est modifié.**
   Ajoute `nettoyer:True` pour voir aussi ce qui serait supprimé.
3. `/setup appliquer` : même aperçu, puis bouton **Appliquer**.
   - Une **sauvegarde complète** de la structure actuelle est faite avant toute modification, dans `data/sauvegardes/`. Elle se réimporte avec `/setup importer`.
   - Les salons existants sont **repris**, pas recréés : `général` devient `💬・général` dans la bonne catégorie, et ses messages restent.
   - `nettoyer:True` supprime en plus les salons et rôles absents de la structure. Les tickets ouverts, le rôle Booster et les salons obligatoires de la Communauté ne sont jamais supprimés.
4. `/setup panneaux` : poste (ou met à jour) le règlement, le menu des tickets, la whitelist, le menu des rôles et le statut GMod.
5. Donne-toi le rôle **👑 Fondateur**, et attribue les grades du staff.

Tu peux relancer `/setup appliquer` et `/setup panneaux` autant de fois que tu veux. S'il n'y a rien à faire, le bot le dit.

## 5. Personnaliser

Tout se règle dans **deux fichiers**, sans toucher au code. Après une modification : `npm run check`, puis redémarrer le bot.

💡 Ouvre **`apercu-serveur.html`** dans ton navigateur pour voir la structure avant de l'appliquer : liste des salons, des rôles, et qui voit quoi (menu « Voir le serveur en tant que »). Régénère-la avec `npm run apercu` après chaque modification.

### `config/structure.json` : salons, rôles, permissions

- `roles` : du plus haut au plus bas. `key` est l'identifiant fixe utilisé par le bot ; `name` est le nom affiché, modifiable librement.
- `aliases` : anciens noms à reprendre sur ton serveur actuel. Exemple : `["général", "discussion"]`.
- `presets` : jeux de permissions réutilisables (`membres`, `rp`, `staff`, `logs`…). Un salon sans `permissions` hérite de sa catégorie.
- Types de salons : `text`, `announcement`, `voice`, `stage`, `forum`.

**Logique d'accès par défaut :**

| Rôle | Voit |
|---|---|
| Personne (nouvel arrivant) | `📜・règlement` et `👋・bienvenue` |
| 🌸 Citoyen (règlement accepté) | Infos, communauté, serveur GMod, support, vocaux |
| ✅ Whitelisté | En plus, la catégorie 🎭 ROLEPLAY |
| 🔰 Staff (ajouté automatiquement à tout grade staff) | Staff, tickets |
| 🛡️ Admin / ⚔️ Modo | Logs |

### `config/config.json` : les systèmes

| Clé | Utilité |
|---|---|
| `serverName`, `color`, `footer`, `logoUrl`, `bannerUrl` | Identité visuelle des messages du bot |
| `verification.rules` | Texte du règlement (une ligne par règle) |
| `whitelist.questions` | 5 questions max (limite Discord) : `short` ou `paragraph`, `min`, `max` |
| `tickets.types` | Types de tickets, avec les rôles qui les voient (`roleKeys`) |
| `warns.thresholds` | Sanctions automatiques : 3 warns = mute 1 h, 5 = mute 24 h, 7 = kick, 10 = ban |
| `levels.rewards` | Niveau → rôle gagné |
| `automod` | Filtres activés, mots interdits, rôles exemptés |
| `gmod.host` / `port` / `displayAddress` | IP de ton serveur GMod (port de requête = port du jeu, 27015 par défaut) |
| `gmod.collectionUrl`, `websiteUrl`, `joinUrl` | Boutons sous le statut (Discord n'accepte que des liens `https://`) |

Les données (niveaux, warns, tickets, candidatures…) sont dans `data/db.json`. Sauvegarde ce dossier de temps en temps.

## 6. Adapter à Shibuya

Je n'ai pas accès à Discord depuis l'endroit où ce bot a été écrit. Je n'ai donc vu ni ton serveur, ni Shibuya. La structure fournie est celle, classique, d'un Discord DarkRP whitelisté. Pour coller exactement à Shibuya :

1. **La méthode rapide** : suivre [GUIDE_MODELE_SERVEUR.md](GUIDE_MODELE_SERVEUR.md). Avec le modèle de Shibuya, `/setup exporter` donne le JSON exact de sa structure.
2. **La méthode propre** : ouvrir ce JSON à côté de `config/structure.json` et recopier les **noms** de Shibuya dans les `name`, **en gardant les `key`** (le bot s'en sert pour trouver le salon des tickets, de la whitelist, etc.). Ajouter ou supprimer des salons librement. Seules les `key` citées dans `config.json` doivent exister (`npm run check` le vérifie).
3. Adapter dans `config.json` les textes (règlement, questions whitelist, types de tickets) à ceux de Shibuya.

Si Shibuya a un système qui n'est pas dans la liste en haut, il est facile à ajouter : un fichier dans `src/features/`, déclaré dans `src/features/index.js`.

## 7. Commandes

| Membres | Staff | Admin |
|---|---|---|
| `/serveur` `/rang` `/classement` `/suggestion` `/profil` `/avatar` `/infos-serveur` `/vocal …` `/aide` `/ping` `/ticket fermer` | `/warn` `/warns` `/unwarn` `/mute` `/unmute` `/kick` `/ban` `/unban` `/clear` `/lock` `/unlock` `/slowmode` `/whitelist …` `/ticket ajouter / retirer / renommer` `/sondage` `/dire` | `/setup …` `/annonce` `/giveaway …` `/xp …` |

Qui voit quelle commande dans Discord se règle aussi dans *Paramètres du serveur → Intégrations → ton bot*.

## 8. Dépannage

| Problème | Solution |
|---|---|
| `Connexion impossible : le token est invalide` | Régénérer le token (onglet Bot) et le recopier dans `.env` |
| `DisallowedIntents` | Activer les deux intents de l'étape 2.3 |
| Les commandes `/` n'apparaissent pas | `npm run deploy`, puis redémarrer Discord (Ctrl+R) |
| « Rôle au-dessus du bot » dans le rapport | Monter le rôle du bot tout en haut (étape 2.5) |
| Salons d'annonces créés en salons texte | Activer la Communauté Discord, puis relancer `/setup appliquer` |
| Statut GMod « hors ligne » alors qu'il tourne | Vérifier `gmod.host` et `port`, et que le port UDP est ouvert vers la machine du bot |
| Les compteurs ne se mettent pas à jour | Normal : Discord limite à 2 renommages de salon par 10 minutes |

## 9. Développement

```bash
npm run apercu  # génère apercu-serveur.html : salons et rôles, « voir en tant que » nouvel arrivant / citoyen / staff…
npm test        # 19 tests : moteur de structure sur un faux Discord, requête GMod, limites Discord des panneaux…
npm run check   # cohérence config.json ↔ structure.json
```

Organisation :

```
src/
  index.js              connexion, routage des commandes, boutons, menus, formulaires et événements
  deploy-commands.js    enregistrement des commandes slash
  check.js              vérification hors ligne de la configuration
  lib/
    structure.js        moteur de construction, export, sauvegarde
    a2s.js              requête Source Engine (statut GMod), sans dépendance
    db.js               stockage JSON atomique
    util.js, logger.js
  features/             un fichier par système (setup, welcome, tickets, whitelist, moderation,
                        automod, levels, community, gmod, tempvoice, logs, utility)
```
