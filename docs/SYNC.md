# Synchronisation multi-appareils — P0 à P5

Implémentation des phases **P0 (schéma)**, **P1 (API)**, **P2 (file hors
ligne et client)**, **P3 (consentement et état)**, **P4 (rétention)** et
**P5 (documentation)** de la proposition d'architecture. Les décisions 1 à 7 ont
été validées dans leur **option A**.

Aucune table existante n'est modifiée : `evaluation_modules`, `evaluation_data`,
`attendance`, `supervision_events` et `syllabus_chapters` restent inertes. Le
schéma de synchronisation est additif et rattaché à `users.id`.

## P0 — Migration versionnée

| Élément | Rôle |
|---|---|
| `migrations/000_users.sql` | Table `users` (prérequis, idempotent) |
| `migrations/001_sync.sql` | `sync_modules`, `sync_changes`, `sync_operations`, `sync_conflicts` |
| `scripts/migrate.mjs` | Lanceur idempotent, registre `schema_migrations` (version + SHA-256) |
| `npm run db:migrate` | Applique les migrations non encore appliquées |

```bash
# DATABASE_URL doit être défini dans .env.local
npm run db:migrate
```

Garanties du lanceur :

- une migration n'est appliquée qu'une fois ;
- un fichier déjà appliqué dont l'empreinte change est refusé (erreur, aucune
  réécriture silencieuse) ;
- les instructions sont séparées par `;` et les commentaires `--` retirés :
  ne pas utiliser de corps `$$ … $$` dans les migrations ;
- en cas d'échec, la migration n'est pas enregistrée et peut être rejouée.

## P1 — API de synchronisation

| Route | Garde | Rôle |
|---|---|---|
| `GET /api/sync/pull?cursor=&limit=` | origine + 600 req/10 min + session | Modules modifiés depuis `cursor`, tombstones compris |
| `POST /api/sync/push` | origine + 120 req/10 min + session | Lot de 10 opérations maximum |
| `GET /api/sync/status` | origine + 600 req/10 min + session | Révision serveur, nombre de modules, dernier changement |

L'identité vient **exclusivement** du cookie JWT (`getSession(req).userId`) :
aucun `userId` client n'est lu, et le schéma zod (`strict`) refuse sa présence.

### Statuts d'une opération

| Statut | Signification |
|---|---|
| `applied` | Révision de base à jour, écriture acceptée |
| `merged` | Base en retard, fusion sans conflit |
| `conflict` | Fusion avec arbitrage (dernière écriture gagne), perdant archivé |
| `duplicate` | `opId` déjà appliqué (retry réseau) |
| `rejected` | Payload invalide, module d'un autre compte, logo > 500 Ko… |

### Règles appliquées

- **Fusion à trois voies par champ** (`src/lib/sync/merge.ts`) : objets
  récursifs, tableaux d'objets unis par `id`, présences par couple
  `(date, étudiant)`, noms en union ordonnée.
- **Arbitrage** : `clientUpdatedAt` (borné à +5 min), départage déterministe
  par `deviceId` à égalité stricte. La version perdante est conservée dans
  `sync_conflicts`.
- **Optimistic locking** : écriture conditionnée à la révision lue ; en cas de
  course, relecture et refusion (5 tentatives).
- **Idempotence** : `sync_operations (user_id, op_id)`.
- **Isolation** : toutes les requêtes portent `WHERE user_id = …`. Un
  `moduleId` inconnu du compte avec `baseRevision > 0` est `rejected`.
- **Décision 4 (A)** : `pdfDataUrl` est retiré du document synchronisé (il
  reste local) ; un logo de plus de 500 Ko est refusé.
- **Bornes** : 1 Mo par module, 4 Mo par requête (413), 10 opérations par lot.

## P2 — File hors ligne et client de synchronisation

| Élément | Rôle |
|---|---|
| `src/lib/sync/outbox.ts` | File IndexedDB (`GradeAssist_Sync`) et état durable (curseur, révisions, bases) ; repli mémoire |
| `src/lib/sync/client.ts` | Cycle push → pull, lots de 10, reprises 2/5/15/60 s |
| `src/lib/sync/sanitize.ts` | Nettoyage partagé client/serveur (PDF exclu) |
| `src/lib/sync/consent.ts` | Garde de consentement (DÉCISION 2) |
| `src/app/page.tsx` | Branchement après `persist()`, tombstones, sondage 30 s |

### Cycle

1. **push** des opérations en attente, par lots de 10, avec `baseRevision` et
   `baseSnapshot` (fusion à trois voies côté serveur) ;
2. **pull** depuis le curseur, page par page, tombstones compris.

Pousser avant de tirer évite qu'une version distante écrase une saisie locale
pas encore envoyée. Une version distante n'est adoptée que si le module local
est identique à sa base ; sinon la saisie en cours est conservée et le push
suivant la fusionne.

### File hors ligne

- une seule opération en attente par module : dix saisies hors ligne donnent un
  seul envoi, avec la dernière version et la révision de base d'origine ;
- `opId` stable jusqu'à l'acquittement, ce qui rend idempotent un renvoi après
  coupure réseau ; l'identifiant change à chaque nouvelle saisie (contenu
  différent = nouvelle opération) ;
- IndexedDB indisponible (mode privé, navigateur ancien) → repli mémoire
  signalé en console : la session reste cohérente, la file est perdue au
  rechargement.

### Suppressions

Une suppression écrit un **tombstone** (`type: 'delete'`) dans la file, retire
la base locale et conserve la révision connue comme `baseRevision`. Le serveur
garde le module en `deleted_at`, que le pull propage aux autres appareils ; un
appareil sans modification postérieure supprime alors le module localement. Si
plus aucune matière ne reste, `page.tsx` recrée un module vierge.

### Reprises et erreurs

| Situation | Comportement |
|---|---|
| Réseau coupé, 5xx | nouvel essai après 2 s, 5 s, 15 s, 60 s (5 tentatives) |
| 429 | attente indiquée par `Retry-After` |
| 401 | aucun nouvel essai : la session doit être rétablie |
| 400 / 413 | aucun nouvel essai : le lot serait refusé à l'identique |

### Consentement (DÉCISION 2)

`hasSyncConsent()` garde la synchronisation : la file se remplit, mais aucun
envoi n'a lieu avant l'accord de l'enseignant. Le bandeau qui le recueille
(`setSyncConsent(true)`) relève de P3 (voir la section suivante) — pendant P2,
`page.tsx` ne lançait ni le cycle initial, ni le sondage de 30 s (focus /
`online`).

### Écart corrigé pendant P2

À horodatage strictement égal et pour un **même** appareil, l'opération reçue
est désormais considérée comme la plus récente (`deviceId >= dernierAppareil`).
Sans cela, une modification suivie d'une suppression dans la même milliseconde
était refusée comme « serveur gagnant » : la suppression était perdue.

## P3 — Consentement, indicateur d'état, reprise

Rien n'est envoyé avant que l'enseignant ait accepté le stockage serveur
(DÉCISION 2). Le bandeau `SyncConsentBanner` recueille cet accord ; l'accord
enregistré (`gradeAssist_syncConsent`) déclenche immédiatement un premier cycle,
puis le sondage de 30 s, `online` et `focus` (`useSync`).

`useSync` (`src/lib/sync/use-sync.ts`) possède le client, le consentement, le
sondage et l'état affiché :

| Champ | Rôle |
| --- | --- |
| `status` | libellé, description, tonalité, possibilité de réessayer |
| `consent` | affichage du bandeau |
| `ready`, `persistent` | client prêt ; file IndexedDB durable ou en mémoire |
| `grantConsent`, `retry` | acceptation ; nouvelle tentative immédiate |
| `noteModules`, `noteDeleted` | file hors ligne ; tombstones |
| `reset` | purge de la file et de l'état à la déconnexion |

`src/lib/sync/status.ts` transforme les faits bruts en messages : préparation
(stockage local en cours d'ouverture), hors ligne,
session expirée (sans « Réessayer »), trop de requêtes, serveur indisponible,
modification refusée, `n` modifications en attente, dernier échange à HH:MM. Une
erreur inconnue ne montre jamais son détail technique : l'enseignant lit que ses
données restent sur l'appareil.

Une erreur n'arrête pas le sondage — le cycle suivant réessaie seul — et le
bouton « Réessayer » (pastille de l'en-tête et message d'erreur) lance un cycle
immédiat sans interrompre la saisie. Une file ouverte en repli mémoire (IndexedDB
refusé) est signalée dans la description : elle ne survit pas au rechargement.

**Déconnexion** (`Fichier → Se déconnecter`) : `reset()` vide la file et remet le
curseur, l'identifiant d'appareil et les bases à zéro, puis l'accord est retiré.
Un autre compte ne peut donc hériter ni des envois ni du consentement du
précédent ; les modules restent sur l'appareil et les données déjà envoyées
restent sur le serveur.

## Tests

```bash
npm test        # Vitest : fusion, API, client, file hors ligne, état affiché
npm run typecheck
```

Les tests d'intégration exercent les vrais route handlers avec un magasin en
mémoire (`tests/sync/memory-store.ts`) : garde 401/403, validation 400, 413,
idempotence, fusion inter-appareils, conflits, tombstones et isolation des
comptes. Ils ne nécessitent pas `DATABASE_URL`.

Les tests du client (`tests/sync/client.test.ts`) passent par la vraie logique
serveur (`pushOperations` / `pullModules`) sur ce magasin mémoire : deux
appareils hors ligne, fusion de champs différents, arbitrage de conflit,
tombstone, PDF local préservé, lots de 10, pagination et reprises.

La file IndexedDB est exercée en Node via `fake-indexeddb`
(`tests/sync/outbox-indexeddb.test.ts`) : ouverture, fermeture, réouverture de la
connexion partagée, persistance de l'état entre deux ouvertures. Restent à
vérifier dans un vrai navigateur : navigation privée (repli mémoire), éviction du
stockage et parcours de bout en bout avec une session réelle et un serveur
Postgres.

## P4 — Rétention et journaux

| Élément | Rôle |
|---|---|
| `scripts/purge-sync.mjs` | Purge idempotente des conflits, tombstones et journal |
| `src/app/api/cron/purge/route.ts` | Route quotidienne du cron Vercel (mêmes seuils, protégée par `CRON_SECRET`) |
| `npm run db:purge` | Applique la purge sur `DATABASE_URL` |
| `migrations/002_sync_retention.sql` | Index des colonnes de purge |

### Seuils (option A)

| Donnée | Conservation | Justification |
|---|---|---|
| `sync_conflicts` (versions perdantes) | 90 jours | Récupération manuelle possible d'une saisie écrasée |
| `sync_modules` avec `deleted_at` (tombstones) | 30 jours | Laisse à un appareil absent le temps de voir la suppression |
| `sync_changes` | 90 jours **et** 100 000 entrées par compte (les plus récentes) | Curseur de pull ; borne un compte très actif sans priver les autres |

Le plafond est calculé **par compte** (`row_number() OVER (PARTITION BY
user_id)`), jamais avec un `LIMIT` global : un compte ne peut pas faire
disparaître le journal d'un autre.

```bash
npm run db:purge
# → Purge de rétention de la synchronisation
#     seuils           : conflits avant …, tombstones avant …, journal avant …
#     conflits         : 3 supprimé(s)
#     tombstones       : 1 supprimé(s)
#     journal (âge)    : 0 supprimé(s)
#     journal (plafond): 0 supprimé(s) (max 100000/compte)
```

Propriétés :

- **idempotent** : les seuils sont des instants absolus ; rejouer la purge le
  même jour ne supprime plus rien et ne renvoie pas d'erreur ;
- **comptable** : chaque catégorie est une instruction unique
  (`WITH deleted AS (DELETE … RETURNING 1) SELECT COUNT(*)`), donc atomique ;
- **configurable** pour les essais : `SYNC_CONFLICT_RETENTION_DAYS`,
  `SYNC_TOMBSTONE_RETENTION_DAYS`, `SYNC_CHANGES_RETENTION_DAYS`,
  `SYNC_CHANGES_MAX_PER_USER`. Une valeur non entière ou ≤ 0 arrête le script
  au lieu d'élargir la purge ;
- **planifiable** : aucune dépendance au serveur Next. Deux déclencheurs :
  `npm run db:purge` à la main, et le cron Vercel décrit ci-dessous.

### Planification (cron Vercel)

`vercel.json` déclare une tâche quotidienne à 03:00 UTC (04:00 à Alger) :

```json
"crons": [{ "path": "/api/cron/purge", "schedule": "0 3 * * *" }]
```

La route `GET /api/cron/purge` applique exactement les mêmes instructions que
le script, via `purgeSync()`. Elle exige `Authorization: Bearer $CRON_SECRET` :
Vercel l'ajoute seul quand la variable `CRON_SECRET` existe dans le projet.
Sans ce secret, la route répond 503 et ne fait rien — une purge jamais ouverte.

Variables à définir dans Vercel (Production) :

| Variable | Rôle |
|---|---|
| `DATABASE_URL` | Connexion Neon utilisée par la purge |
| `CRON_SECRET` | Jeton du cron (`openssl rand -base64 32`) |

Vérifier qu'elle a tourné :

1. Vercel → projet → onglet **Cron Jobs** : la ligne `/api/cron/purge` affiche
   la dernière exécution et son code HTTP (attendu : 200).
2. Vercel → **Logs** de la fonction : la ligne `[cron/purge] terminé …` avec les
   quatre volumes.
3. À la main, sans attendre le cron :
   `curl -H "Authorization: Bearer $CRON_SECRET" https://<domaine>/api/cron/purge`
   → `{"ok":true,"deleted":{…},"cutoffs":{…}}`.
4. Un second appel le même jour renvoie `0` partout : la purge est idempotente.

### Conséquence assumée

Un appareil absent plus de 30 jours ne reçoit plus le tombstone ; s'il
re-pousse ensuite son module, l'opération est `rejected` (`baseRevision > 0`
sans module correspondant) et la copie locale reste sur l'appareil. Aucune
donnée d'un autre compte n'est concernée, et aucune écriture silencieuse n'a
lieu.

### Journaux

Vérifié par `tests/sync/logging.test.ts`, sur deux angles :

- **statique** : dans les routes `/api/sync/*` et `src/lib/sync/{service,
  store,postgres-store}.ts`, aucun appel `console.*` ne reçoit un document,
  un `payload`, un `baseSnapshot`, une opération ni un corps de requête ;
  seul `error.message` est journalisé ;
- **dynamique** : un cycle complet (push, pull, status) sur un document
  contenant un nom d'étudiant et une note n'écrit rien dans la console.

Le script de purge n'imprime que des volumes et des seuils. Restent hors
périmètre (aucune donnée pédagogique, mais à traiter si l'on veut un jour des
logs muets) : `console.error("[/api/auth] Erreur interne:", err)` et
`console.log('✅ Base de données initialisée')` dans `src/lib/db.ts`.

## P5 — Documentation

La promesse « les données ne quittent jamais l'appareil » a été corrigée dans
les quatre documents qui la portaient :

| Document | Ce qui a changé |
|---|---|
| `README.md` | §2 : « par défaut, tout reste sur l'appareil », tableau de ce qui est synchronisé et de ce qui ne l'est jamais ; commandes `db:migrate` / `db:purge` ; §7 et §8 (limites) ; renvoi vers ce document |
| `ARCHITECTURE.md` | principe directeur corrigé ; §5 « Synchronisation multi-appareils » (unité, fusion, tombstones, tables, rétention, client) ; routes API ; structure `src/lib/sync/` ; dette connue mise à jour |
| `SECURITY.md` | §5 « Données synchronisées » : consentement, isolation des comptes, champs jamais transmis, journalisation, rétention, limites assumées (stockage en clair) ; variables d'environnement de purge |
| `NOTICE_D_UTILISATION.md` | §10.2 : activation, pastille d'état, travail hors ligne, fusion entre deux appareils, déconnexion ; deux questions fréquentes ajoutées |
| `.env.example` | seuils de rétention, commentés |

## Vérifier sur un vrai PostgreSQL

`tests/sync/api.test.ts` tourne sur le magasin mémoire : les clauses
`WHERE user_id` et la contrainte `UNIQUE (user_id, module_id)` n'y sont pas
exercées. Un second test les couvre sur PostgreSQL :

- `tests/sync/postgres-isolation.test.ts` : deux comptes, même `moduleId`,
vérifie que le pull, le statut et les lignes SQL restent séparés, puis que la
suppression des comptes ne laisse aucune ligne (cascade) ;
- il ne s'exécute que si `SYNC_TEST_DATABASE_URL` est défini ; sinon il est
ignoré, donc `npm test` n'a jamais besoin d'une base ;
- en local : `SYNC_TEST_DATABASE_URL="$DATABASE_URL" npx vitest run tests/sync`.

`.github/workflows/sync-postgres.yml` exécute ce test à chaque push et PR sur
`main` : migrations (`npm run db:migrate`) puis `npx vitest run tests/sync`.
Prérequis : le secret de dépôt `SYNC_TEST_DATABASE_URL` doit pointer vers une
branche Neon dédiée aux tests, jamais la production. Sans ce secret, le
workflow échoue explicitement au lieu d'ignorer le test.

- Vérifier dans un vrai navigateur : bandeau de consentement, pastille d'état,
  message d'erreur avec « Réessayer », repli mémoire en navigation privée.
