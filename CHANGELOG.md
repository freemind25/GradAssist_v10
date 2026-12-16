# Journal des modifications

Toutes les dates sont au format JJ/MM/AAAA.

## Non publié — évaluation par sous-groupe en atelier (16/12/2026)

### Sous-groupes

- **Évaluation par sous-groupe** : un atelier peut créer des sous-groupes, assigner leurs membres et saisir une grille de notes propre à chaque sous-groupe (`src/components/subgroup-evaluations.tsx`, `src/lib/subgroup-grades.ts`). Le bouton est accessible dans l'onglet « Évaluation » des modules de type atelier.
- **Notes individuelles** : chaque membre reçoit par défaut la note du sous-groupe. Un champ par membre permet de lui attribuer une note différente.
- **Résultats** : le bouton « Enregistrer les résultats du sous-groupe » crée un résultat validé par membre, qui alimente le PV et les alertes comme les autres résultats d'atelier.
- **Renommage** : le nom d'un étudiant renommé suit aussi dans les sous-groupes et ses notes individuelles.

### Tests

- **Sous-groupes** : calcul des points, note individuelle, construction des résultats par membre (`tests/grades/subgroup-grades.test.ts`).

## Non publié — notes par étudiant dans le modèle (10/12/2026)

### Renommage d'un étudiant

- **Données liées au nom** : quand un étudiant est renommé, sa note, ses présences, ses notes rapides et ses groupes de travail suivent le nouveau nom (`src/lib/student-rename.ts`). Le PV et les alertes gardent ainsi le lien avec l'étudiant.
- **Deux points de saisie** : le renommage s'applique depuis l'onglet « Évaluation » comme depuis l'onglet « Informations ».
- **Collision de noms** : si le nouveau nom existe déjà, le nom renommé fait foi, sans doublon.

### Modèle

- **`StudentResult` exploité partout** : `src/lib/student-grades.ts` centralise le calcul de la note finale d'une matière classique (CC × poids + examen), la conversion d'un résultat sur 20 et la recherche d'un étudiant. Le PV de notes, les exports « Matière classique » et les alertes lisent désormais ces résultats au lieu d'une note globale.
- **Saisie unique par étudiant** (`src/components/standard-grades-table.tsx`) : chaque étudiant d'une matière classique ou d'un MOOC a ses notes CC et examen, enregistrées avec le module. Le formulaire global ne garde que la pondération, pour éviter deux saisies concurrentes.
- **Rapports et assistant IA** : ils lisent les notes par étudiant au lieu d'une note globale de module.

### Migration du format de sauvegarde

- **Format version 2** : à l'import, les résultats sont complétés (type de module, barème, note recalculée). Une ancienne évaluation validée sans résultat est convertie : un atelier donne un résultat pour le groupe évalué, une matière classique un résultat seulement si un seul étudiant est concerné.
- **Migration une seule fois** : une marque locale (`gradeAssist_studentResultsFormat`) empêche de rejouer la conversion à chaque chargement. La sortie est déterministe et les modules ne sont réécrits qu'au premier passage.
- **Aucune donnée remplacée** : un résultat déjà enregistré est conservé.

### PV, exports et alertes

- **PV de notes** : les colonnes « Note CC » et « Note corrigée » affichent la note validée de chaque étudiant, et le bouton existe pour tous les types de module.
- **Exports « Matière classique »** : CSV et PDF des notes CC, examen et moyenne, par étudiant.
- **Étudiants à risque** : le seuil de note (`gradeThreshold`) est enfin appliqué, sur la note individuelle ramenée sur 20.

### Tests

- **Notes et migration** : calcul, conversion sur 20, remplacement sans doublon, import version 1, conversion d'anciens modules, conservation des résultats existants (`tests/grades/`, `tests/backup/`, `tests/module-store/`).

## 2.9.14 — vérification et application des mises à jour (10/12/2026)

### Fonctionnalités

- **Mise à jour depuis l'aide** : le dialogue « ? » vérifie la dernière version via `/api/health` (le champ `version` est lu même sur une réponse 503), affiche la version installée et propose « Mettre à jour maintenant ». L'action vide le cache du service worker puis recharge l'application.
- **Conservation des données** : la migration de version garde les modules remplis au lieu de les remplacer ; seul un ancien module par défaut vide est remplacé. Une copie de sécurité reste prise avant tout remplacement.

### Tests

- **Migration de version** : trois tests vérifient qu'un module ancien rempli et un module personnalisé sont conservés, et qu'un module ancien vide est remplacé.

## 2.9.13 — synchronisation multi-appareil, audit et consolidation (09/12/2026)

### Fonctionnalités

- **Synchronisation multi-appareil** : push/pull via Neon Postgres, isolation des comptes, purge de rétention quotidienne (cron).
- **Vérification d'intégrité** : tests d'isolation Postgres en CI, migration `000_users.sql`.

### Maintenance

- **Audit du texte agent-facing** : suppression du skill Genkit mort (21 061 octets), branche tombstone `audit/tombstone-agent-facing-text`, tests de garde.
- **Consolidation** : retrait du code Genkit orphelin (`src/ai/`) et de ses dépendances.

## Non publié — découpage des gros composants (26/11/2026)

### Dette

- **`app/page.tsx` (956 → 650 lignes)** : le stockage local quitte la page.
  `lib/module-store.ts` regroupe les clés, la création d'un module vierge, la
  lecture avec migration de version et l'écriture (qui signale désormais le
  quota dépassé par un booléen, sans passer par l'état du composant). Les deux
  dialogues de matière passent dans `components/module-dialogs.tsx`, et
  `lib/app-version.ts` devient la seule définition de `APP_VERSION`.
- **`components/syllabus-tracker.tsx` (872 → 466 lignes)** : les helpers purs
  (arbre des chapitres, progression, filtrage, modèle de départ) passent dans
  `lib/syllabus.ts`, le stockage IndexedDB et le décodage des data URLs dans
  `lib/syllabus-pdf-store.ts`, la ligne de chapitre et l'aperçu PDF dans
  `components/syllabus/`. Le décodage base64, dupliqué à trois endroits, est
  désormais fait une fois (`decodeDataUrl`).
- **Accès typé à `lastAutoTable`** : `lib/pdf-autotable.ts` remplace les deux
  `(doc as any).lastAutoTable.finalY` des exports PDF.

## Non publié — parcours critique testé en CI et version unique (26/11/2026)

### Tests

- **Smoke test Cypress exécuté en CI** (`cypress/e2e/00-smoke.cy.ts`, job
  `e2e`) : identification en mode invité, création d'une matière, sections du
  module, persistance dans le `localStorage` après rechargement, rappel de
  sauvegarde puis disparition du rappel après export. Les sept anciens specs
  (`01-` à `07-`) décrivaient une interface disparue — sélecteur « Module
  Actif », bouton « Nouveau », modules « Atelier Projet de Ville 1 » — et
  n'auraient jamais pu passer ; ils sont retirés plutôt que laissés en échec.

### Dette

- **Version unique** : `package.json` (2.9.12) est désormais la seule source,
  injectée au build dans `NEXT_PUBLIC_APP_VERSION`. `page.tsx` annonçait encore
  `2.8.0` et `/api/health` retombait sur cette même valeur obsolète.
- **Page d'installation Android** : elle citait encore `GradeAssist-2.9.10.apk`.
  Le nom affiché suit désormais la version publiée.

## Non publié — filet de sécurité sur les données (26/11/2026)

Les données pédagogiques ne quittent pas l'appareil : le `localStorage` n'est
pas une sauvegarde. Ce lot rend cet écart visible, et réversible.

### Sauvegarde

- **Bandeau de rappel** (`src/components/backup-reminder.tsx`) : apparaît dès
  qu'aucune sauvegarde n'a été téléchargée, puis au-delà de 7 jours sans
  export. Export direct depuis le bandeau, masquable pour la session.
- **Suivi de la dernière sauvegarde** (`src/lib/backup-service.ts`) : la date
  du dernier export est mémorisée et affichée en pied de page, à côté du volume
  de données.
- **Copie de sécurité automatique** avant toute restauration de fichier ou
  migration de version : l'état précédent reste restaurable depuis le bandeau,
  via le même dialogue de confirmation que l'import. La copie ne contient pas
  les PDF de canevas ni les logos, volumineux et déjà couverts par l'export
  manuel, afin de ne pas consommer le quota du navigateur.

### Robustesse

- **`src/app/error.tsx` et `src/app/global-error.tsx`** : une exception de rendu
  affiche un écran explicatif avec « Réessayer » (ou « Recharger
  l'application »), au lieu d'une page blanche. Aucune donnée locale n'est
  touchée par ce chemin.

## Non publié — chantier « audit P0 » (22/11/2026)

Série de corrections issues de l'audit de sécurité et de fiabilité. L'objectif
de ce lot est de rendre l'application sûre à diffuser : plus de secret dans le
dépôt, plus de route API ouverte, plus de perte de données silencieuse.

### Sécurité

- **Clé API Mistral retirée du dépôt.** `SESSION_MEMORY.md` contenait deux clés
  réelles en clair ; le fichier est supprimé du suivi et ignoré par git. La clé
  doit être révoquée (voir `SECURITY.md`).
- **Keystore Android retiré du dépôt.** `android/app/gradeassist-release.keystore`
  et les mots de passe en clair de `android/app/build.gradle` sont remplacés par
  deux sources : `android/keystore.properties` (local, ignoré) ou les variables
  `ANDROID_KEYSTORE_*` (secrets GitHub). `assembleRelease` échoue explicitement
  si la signature est absente, au lieu de produire un APK non signé.
- **`push_to_github.sh` réécrit** : plus aucun jeton passé en argument de
  commande (il restait dans l'historique du shell).
- **Routes API protégées** : contrôle d'origine, quota par adresse IP et plafond
  de taille sur `/api/ai` et `/api/mistral` ; limitation des tentatives de
  connexion (10 / 15 min) et d'inscription (5 / h) sur `/api/auth`.
- **Politique de confidentialité corrigée** : le stockage des jetons Drive et de
  la clé IA est décrit tel qu'il est (stockage local de l'appareil, non
  chiffré), et le transfert du contexte pédagogique aux fournisseurs d'IA est
  désormais mentionné. Une note éditoriale oubliée, qui exposait une adresse
  personnelle, a été supprimée de la page publique.

### Fiabilité des données

- **Sauvegarde et restauration** (menu Fichier) : export JSON de tous les
  modules, réimport avec choix entre remplacement et ajout, validation du
  fichier et complétion des champs manquants.
- **Alerte de quota** : un échec d'écriture dans le stockage local n'est plus
  seulement journalisé en console ; un bandeau explique la situation et renvoie
  vers la sauvegarde. Le pied de page affiche l'espace occupé.
- **Inscription** : l'utilisateur est connecté directement après la création de
  son compte (la route posait déjà le cookie de session).

### Documentation

- `SECURITY.md` : règles de gestion des secrets, procédure de signature Android,
  marche à suivre après exposition, purge de l'historique.
- `scripts/purge-secrets-history.sh` : purge assistée des fichiers sensibles de
  l'historique git (à exécuter par le propriétaire, avec sauvegarde préalable).
- Guide intégré : les sections « Synchronisation Cloud » et « export Excel »,
  qui décrivaient des fonctionnalités inexistantes, sont remplacées par la
  sauvegarde par fichier.

### Reste à faire (actions du propriétaire)

1. Révoquer la clé Mistral et l'ancien jeton GitHub.
2. Décider du sort du keystore exposé (conservation avec rotation planifiée, ou
   nouvelle signature).
3. Créer les quatre secrets Android dans GitHub Actions.
4. Exécuter `scripts/purge-secrets-history.sh`, puis `git push --force`.
5. Faire relire la politique de confidentialité modifiée.
