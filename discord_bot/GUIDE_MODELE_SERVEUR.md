# Option 1 — Copier un serveur avec un modèle Discord (sans code)

Discord sait copier **la structure** d'un serveur grâce aux *modèles de serveur*.

| Copié ✅ | Pas copié ❌ |
|---|---|
| Catégories et salons (noms, sujets, ordre) | Messages et historique |
| Rôles (noms, couleurs, permissions) | Membres et rôles attribués |
| Permissions de chaque salon | Bots (et leurs systèmes : tickets, whitelist…) |
| Paramètres du serveur (notifications par défaut, salon AFK…) | Emojis, stickers, bannière, icône |
| | Webhooks, intégrations, événements |

> ⚠️ Un modèle **crée un nouveau serveur**. Il ne modifie pas ton serveur actuel.
> Pour l'appliquer à ton serveur existant sans perdre les membres, lis la partie [3](#3-appliquer-la-structure-à-ton-serveur-actuel-sans-perdre-les-membres).

---

## 1. Obtenir le lien du modèle de Shibuya

Il faut la permission **Gérer le serveur** sur Shibuya. Si tu ne l'as pas, demande à un admin de Shibuya de faire ces étapes et de t'envoyer le lien.

1. Ouvrir Shibuya → clic sur le nom du serveur (en haut à gauche) → **Paramètres du serveur**.
2. Menu de gauche → **Modèle de serveur** (*Server Template*).
3. Donner un nom et une description → **Générer le modèle**.
4. **Copier** le lien. Il ressemble à `https://discord.new/AbCdEfGhIjKl`.

Si le lien existe déjà mais n'est plus à jour : bouton **Synchroniser le modèle**.

## 2. Créer un serveur à partir du lien

1. Ouvrir le lien `discord.new/...` dans un navigateur (ou le coller dans Discord et cliquer dessus).
2. Choisir un nom et une icône → **Créer**.

Le serveur obtenu a la même structure que Shibuya, mais il est vide.

## 3. Appliquer la structure à ton serveur actuel (sans perdre les membres)

C'est là que le bot (option 2) prend le relais. Il sait **lire** un serveur et **réappliquer** sa structure sur un autre, en reprenant les salons existants au lieu de les recréer. Les messages et les membres sont conservés.

1. Créer un serveur temporaire depuis le modèle (étape 2).
2. Inviter le bot sur **ce serveur temporaire** (voir le [README](README.md#2-créer-le-bot-sur-discord)). Lancer le bot sur ce serveur : mettre son ID dans `GUILD_ID`, puis `npm run deploy` et `npm start`.
3. Dans le serveur temporaire : `/setup exporter`. Le bot envoie un fichier `structure-xxx.json`.
4. Remettre l'ID de **ton vrai serveur** dans `GUILD_ID`, puis `npm run deploy` et `npm start`.
5. Dans ton vrai serveur : `/setup importer fichier:<le json>`.
   - Le bot affiche un **aperçu** de ce qu'il va créer, renommer et modifier. Rien n'est encore touché.
   - Il réutilise les salons qui existent déjà sous un nom proche : `général` devient `💬・général` avec ses messages.
   - Clique **Appliquer**. Une sauvegarde de l'état actuel est faite automatiquement avant (`data/sauvegardes/`).
6. Supprimer le serveur temporaire.

> Plutôt que d'importer le JSON brut, tu peux aussi l'ouvrir et le recopier dans `config/structure.json`, en ajoutant des `aliases` (anciens noms à reprendre). Tu gardes ainsi un fichier propre, versionné, que tu peux réappliquer quand tu veux avec `/setup appliquer`.

## 4. Ce qu'il reste à faire à la main

- **Icône, bannière, emojis, stickers** : à ré-uploader (Paramètres du serveur → Emoji / Stickers).
- **Communauté Discord** (Paramètres → Activer la Communauté) : nécessaire pour les salons d'annonces « suivables », l'écran d'accueil et l'onboarding. Sans elle, le bot crée les salons d'annonces en salons texte.
- **Attribuer les rôles** aux membres du staff (le bot ajoute automatiquement `🔰 Staff` à toute personne qui a un grade staff).
- **Bots tiers** de Shibuya (musique, etc.) : à inviter séparément. Les systèmes principaux (tickets, whitelist, niveaux, logs, giveaways…) sont déjà dans ce bot.
