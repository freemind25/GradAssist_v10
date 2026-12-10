# Architecture — GradeAssist 2.9.14

> Document de référence technique, aligné sur le code au 22 novembre 2026.
> Les versions antérieures décrivaient une application tout-localStorage qui n'existe plus.

---

## 1. Vue d'ensemble

GradeAssist est une application **Next.js 15 (App Router)** déployée sur Vercel, encapsulée pour Windows (Electron) et Android (Capacitor). Les deux coquilles natives chargent l'URL de production : elles ne contiennent pas l'application.

```
┌──────────────────────────────────────────────────────────────────┐
│ Client (navigateur, WebView Android, fenêtre Electron)           │
│                                                                  │
│  page.tsx  ──état unique──► modules[] + activeModuleId           │
│      │                                                           │
│      ├─► EvaluationModule ──► 12 composants d'onglets            │
│      ├─► localStorage : modules, profil, clé IA, jeton Drive      │
│      ├─► IndexedDB : PDF du canevas (une entrée par module)       │
│      └─► IndexedDB : file de synchronisation (GradeAssist_Sync)   │
└───────────────┬──────────────────────────────────────────────────┘
                │ HTTPS
┌───────────────▼──────────────────────────────────────────────────┐
│ Vercel (Next.js serverless)                                      │
│                                                                  │
│  /api/auth   → Neon (users) + bcrypt + JWT httpOnly              │
│  /api/sync   → Neon (sync_modules, sync_changes, …) [opt-in]      │
│  /api/ai     → proxy BYOK vers 7 fournisseurs (URL côté serveur)  │
│  /api/mistral→ alias historique de /api/ai                        │
│  /api/health → sonde                                               │
│  middleware  → CSP à nonce + en-têtes de sécurité                 │
└──────────────────────────────────────────────────────────────────┘
```

**Principe directeur** : les données pédagogiques restent sur l'appareil par défaut. Elles ne rejoignent le serveur que si l'enseignant, connecté, a donné son accord explicite à la synchronisation (§5). Passent par le réseau : l'authentification (comptes), l'assistance IA (contexte du module, à la demande), l'envoi explicite vers Google Drive, et — sur accord — les modules synchronisés.

---

## 2. Structure réelle

```
src/
├── app/
│   ├── page.tsx                 # orchestrateur : état, onglets, sauvegarde/restauration
│   ├── layout.tsx               # layout racine
│   ├── api/{auth,ai,mistral,health}/route.ts
│   ├── api/sync/{push,pull,status}/route.ts   # synchronisation (session obligatoire)
│   ├── auth/{login,signup}/     # pages orphelines (aucun lien produit)
│   ├── conditions/, confidentialite/
├── components/                  # 12 modules métier + 23 primitives ShadCN (ui/)
│   ├── module-dialogs.tsx       # création / configuration d'une matière
│   └── syllabus/                # ligne de chapitre, aperçu PDF en images
├── lib/
│   ├── app-version.ts           # version unique du client (injectée au build)
│   ├── module-store.ts          # lecture, migration et écriture des modules
│   ├── export-service.ts        # PDF et CSV (jsPDF)
│   ├── export-guard.ts          # enregistrement natif / téléchargement web
│   ├── backup-service.ts        # export/restauration JSON des modules
│   ├── syllabus.ts              # helpers purs du canevas (arbre, progression)
│   ├── syllabus-pdf-store.ts    # PDF du canevas dans IndexedDB
│   ├── platform.ts              # détection WebView / Electron
│   ├── auth.ts, db.ts           # Neon + bcrypt + JWT
│   ├── ai-proxy.ts, ai-providers.ts, api-guard.ts, rate-limit.ts
│   ├── google-drive-service.ts  # OAuth implicite + upload
│   ├── sync/                    # merge, service, store, outbox, client, use-sync, status
│   │   └── postgres-store.ts    # requêtes Neon, toutes filtrées par user_id
│   └── student-names.ts, file-validation.ts, utils.ts
├── config/grading-config.ts     # critères par défaut, barème A+ → F
├── types/index.ts               # modèle de données
└── hooks/                       # use-toast, use-mobile
```

---

## 3. Modèle de données

Tout tient dans un objet unique :

```ts
EvaluationModule {
  id: string;
  name: string;
  type: 'atelier' | 'standard' | 'mooc';
  evaluationData: EvaluationData;   // ~45 champs
}
```

`EvaluationData` regroupe, sans normalisation : identité institutionnelle, étudiants, enseignants, logo (base64), critères (`Criterion[]`), notes sélectionnées (`selectedGrades`), présences (`{[date]: {[nom]: statut}}`), mémoires (`ThesisStudent[]`), canevas (`CourseSyllabus`), notes rapides, groupes, tutorat et configuration d'alertes.

**Limite structurelle** : l'étudiant n'a pas d'identifiant stable, son **nom sert de clé** pour les présences, les notes rapides et les groupes. Deux homonymes s'écrasent ; un renommage perd l'historique. Et surtout, **aucun résultat par étudiant n'est stocké** : `selectedGrades` ne décrit que l'étudiant affiché. C'est ce qui empêche le PV de se remplir et la détection par seuil de note de fonctionner.

---

## 4. État et persistance

- **Propriétaire unique** : `page.tsx` détient `modules[]` et `activeModuleId`; tout descend par props.
- **Persistance isolée** : `lib/module-store.ts` porte les clés `localStorage`, le chargement, la migration de version et l'écriture (retour `false` si quota dépassé) ; `page.tsx` ne garde que l'orchestration.
- **Écriture différée** de 1 000 ms après la dernière modification, plus une écriture forcée sur `pagehide` / `visibilitychange` (sinon la dernière saisie était perdue à la fermeture).
- **Quota** : un échec d'écriture déclenche un bandeau explicite ; le pied de page affiche l'espace occupé.
- **Sauvegarde** : fichier JSON versionné (`backup-service.ts`), restauration avec validation et complétion des champs manquants, au choix « remplacer » ou « ajouter ».

---

## 5. Synchronisation multi-appareils

Fonctionnalité **opt-in** : rien n'est envoyé avant l'accord de l'enseignant (`hasSyncConsent()`), recueilli par un bandeau affiché une fois. Sans accord, la file locale se remplit et attend.

### Unité et transport

| Élément | Choix |
|---|---|
| Unité de synchronisation | un document `EvaluationModule` par `(user_id, module_id)` |
| Transport | `GET /api/sync/pull`, `POST /api/sync/push`, `GET /api/sync/status` |
| Cycle | **push puis pull** ; une seule opération en attente par module |
| Identité | `getSession(req).userId` uniquement ; le schéma zod `strict` refuse tout `userId` fourni par le client |
| Idempotence | couple `(user_id, op_id)`, rejouable après coupure réseau |
| Bornes | 10 opérations par lot, 1 Mo par module, 4 Mo par requête (413), logo ≤ 500 Ko |

### Fusion et conflits

Fusion **à trois voies par champ** (`src/lib/sync/merge.ts`) : objets récursifs, tableaux d'objets unis par `id`, présences par couple `(date, étudiant)`, noms en union ordonnée. `baseSnapshot` accompagne chaque push ; une écriture est conditionnée à la révision lue (*optimistic locking*, 5 tentatives en cas de course).

Arbitrage : `clientUpdatedAt` (borné à +5 min) l'emporte, départage déterministe par `deviceId` à égalité stricte. La version perdante n'est pas jetée : elle est archivée dans `sync_conflicts` (90 jours).

### Suppressions

Une suppression écrit un tombstone (`type: 'delete'`), conservé 30 jours dans `sync_modules.deleted_at`, puis purgé. Un appareil absent au-delà ne reçoit plus la suppression ; son push ultérieur est `rejected` (`baseRevision > 0` sans module correspondant) et sa copie locale reste intacte — aucune donnée n'est écrasée silencieusement.

### Persistance côté serveur

| Table | Contenu | Rétention |
|---|---|---|
| `sync_modules` | dernier état accepté par module et par compte | tombstone 30 j |
| `sync_changes` | journal incrémental lisible par le pull (curseur) | 90 j et 100 000 entrées **par compte** |
| `sync_operations` | acquittements `op_id` (idempotence) | — |
| `sync_conflicts` | versions perdantes, récupérables à la main | 90 j |

Migrations : `migrations/001_sync.sql` et `002_sync_retention.sql`, appliquées par `npm run db:migrate` (registre `schema_migrations`, empreinte SHA-256). Purge : `npm run db:purge` (`scripts/purge-sync.mjs`), idempotente, aussi déclenchée chaque jour par le cron Vercel `/api/cron/purge` (`vercel.json`, protégé par `CRON_SECRET`). Le plafond du journal est calculé par compte (`row_number() OVER (PARTITION BY user_id)`), jamais par un `LIMIT` global.

### Côté client

`src/lib/sync/outbox.ts` (IndexedDB `GradeAssist_Sync`, repli mémoire si le stockage est refusé), `client.ts` (lots de 10, reprises 2/5/15/60 s, `Retry-After` sur 429, aucun nouvel essai sur 401/400/413), `use-sync.ts` (sondage 30 s + `online`/`focus`), `status.ts` (messages), `src/components/sync-status.tsx` (bandeau, pastille, message d'erreur). La déconnexion appelle `reset()` et révoque l'accord.

### Données exclues

`pdfDataUrl` est retiré du document synchronisé (`sanitize.ts`) : le PDF du canevas reste local. Les clés d'API et jetons OAuth ne sont jamais transmis à `/api/sync/*`.

## 6. Routes API

| Route | Rôle | Protection |
|---|---|---|
| `POST /api/auth` | login / signup / logout | quota 10 tentatives / 15 min, 5 inscriptions / h |
| `GET /api/auth` | session courante | — |
| `POST /api/ai` | proxy IA multi-fournisseurs | origine + 30 req / 10 min par IP + plafond 600 k caractères |
| `POST /api/mistral` | alias, fournisseur forcé | idem |
| `GET /api/health` | sonde | publique |
| `POST /api/sync/push` | envoi d'un lot d'opérations | origine + 120 req / 10 min + **session** |
| `GET /api/sync/pull` | modules modifiés depuis un curseur | origine + 600 req / 10 min + **session** |
| `GET /api/sync/status` | révision serveur et volumétrie | origine + 600 req / 10 min + **session** |

Le middleware ne couvre pas `/api` : les contrôles vivent dans `api-guard.ts`. La limitation de débit est en mémoire, donc **par instance** — suffisante contre un abus naïf, pas contre un attaquant distribué (Upstash Redis est prévu dans `.env.example`).

---

## 7. Exports

`export-service.ts` produit les PDF (jsPDF + autoTable) et les CSV (Blob + BOM UTF-8, échappement RFC 4180, protection contre l'injection de formules).

`export-guard.ts` choisit le mode d'enregistrement :

| Environnement | Mécanisme |
|---|---|
| navigateur / PWA | `<a download>` sur une URL `blob:` |
| WebView Android | `Filesystem.writeFile` dans `Documents/GradeAssist/` puis feuille de partage `Share` |

La détection se fait dans `platform.ts` (pont Capacitor ou marqueur `; wv)` du user-agent). Sans elle, la WebView ignorait le téléchargement **sans lever d'erreur**, tout en affichant un message de succès.

---

## 8. Authentification

- `users` (Neon) : `id`, `email`, `password_hash` (bcrypt, 10 tours), `role`, `department`.
- Session : JWT HS256, 8 h, cookie `httpOnly` / `secure` en production / `sameSite=lax`, algorithme épinglé à la vérification.
- **Mode invité** : profil local `role: "guest"`, sans session serveur. C'est un choix produit assumé ; il rend l'authentification non bloquante.
- Aucune vérification d'e-mail, pas de réinitialisation de mot de passe, pas de rotation de session.

---

## 9. Intégration continue et déploiement

| Workflow | Déclencheur | Contenu |
|---|---|---|
| `webpack.yml` (GradeAssist CI) | push et PR sur `main`, manuel | `npm ci`, `tsc --noEmit`, ESLint, `next build` |
| `release.yml` | tag `v*`, manuel | installeur Windows, APK Android signé, publication GitHub Releases |

- Le keystore n'est pas versionné : il est fourni par les secrets `ANDROID_KEYSTORE_*`, et `assembleRelease` échoue si la signature manque.
- Le job `release` exige un tag ; un lancement manuel ne publie rien.
- Cypress n'est exécuté par aucun workflow.

---

## 10. Dette connue

| Sujet | État |
|---|---|
| Résultat par étudiant | présent (`studentResults`, format de sauvegarde 2) ; saisie par étudiant pour les matières classiques ; PV, exports et alertes branchés |
| Rendu arabe des PV | impossible sans police embarquée |
| Synchronisation multi-appareils | implémentée (P0–P4, opt-in) ; jamais exécutée contre un PostgreSQL réel dans cette session, migrations `001`/`002` non appliquées |
| Suite Cypress | 77 tests périmés, hors CI |
| Configuration Cloudflare | `wrangler.toml` et `cloudflare-pages.config.json` obsolètes, builds fantômes |
| Dépendances | 105 vulnérabilités npm signalées ; montées majeures en attente (`zod 4`, `recharts 3`) |
| Composants | 8 fichiers > 500 lignes, logique métier dupliquée (conversion note → points en 3 exemplaires) |
| Synchronisation — vérification | IndexedDB réel, navigation privée, bandeau et pastille jamais vus dans un navigateur |

Le rapport d'audit complet (novembre 2026) détaille ces points et propose un plan d'action priorisé.
