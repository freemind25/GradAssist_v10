# GradeAssist

Application de gestion pédagogique universitaire : évaluation par critères, notes CC/Examen, registre de présences, encadrement de mémoires, canevas de cours, tutorat, rapports et assistant IA.

> Ce document décrit la version **2.9.14** telle qu'elle est réellement implémentée. Les versions précédentes de ce README décrivaient une application obsolète (localStorage seul, deux types de modules, Genkit) — voir `CHANGELOG.md`.

---

## 1. Ce que fait l'application

Un **module** représente une matière, un atelier ou un MOOC. Chaque module possède ses propres données, organisées en onglets.

| Onglet | Contenu | Types concernés |
|---|---|---|
| Informations | université, logo, département, niveau, session, étudiants, enseignants | tous |
| Évaluation | grille de critères pondérés, notes A+ → F | atelier |
| Matière classique | notes CC et examen par étudiant, pondération réglable | standard, MOOC |
| Présences | registre date × étudiant (Présent / Absent / Retard / Excusé) | tous |
| Encadrement | fiches de mémoires, avancement, agenda | tous |
| Canevas | PDF officiel + arborescence de chapitres | tous |
| Tutorat | séances, objectifs, progression, notes | tous |
| Groupes | groupes de travail colorés | tous |
| Notes rapides | observations par étudiant | tous |
| Tableau de bord | moyenne, médiane, écart-type, distribution, mentions | tous |
| Rapports | synthèses texte, envoi Google Drive | tous |
| Assistant IA | chat contextuel, 7 fournisseurs au choix | tous |

**Exports** : fiche individuelle PDF et CSV, synthèse PDF et CSV, PV de notes, registre de présences PDF et CSV, rapports texte.

---

## 2. Où vivent les données

**Par défaut, tout reste sur l'appareil**, dans le navigateur ou la WebView :

| Donnée | Emplacement |
|---|---|
| Modules, notes, présences, encadrement, canevas, tutorat | `localStorage["gradeAssist_modules"]` |
| PDF du canevas | IndexedDB (`GradeAssist_Syllabus`), une entrée par module |
| Profil de l'enseignant (mode invité) | `localStorage["gradeAssist_teacher"]` |
| Clé API du fournisseur IA | `localStorage` — en clair |
| Jeton Google Drive | `localStorage` — en clair |

### Synchronisation entre appareils (sur accord explicite)

Un enseignant **connecté** peut accepter, par un bandeau affiché une seule fois, que ses modules soient conservés côté serveur et retrouvés sur ses autres appareils. Sans cet accord, aucun module n'est envoyé : la file d'attente se remplit localement et attend.

| Synchronisé (compte connecté + accord) | Jamais envoyé |
|---|---|
| modules : notes, présences, encadrement, canevas textuel, logo, tutorat, groupes, notes rapides | PDF du canevas (`pdfDataUrl`) — seul son nom est synchronisé |
| suppressions (tombstones, 30 j) | clé API du fournisseur IA |
| révisions et versions perdantes archivées (90 j) | jeton Google Drive |
| | profil local |

Un logo de plus de 500 Ko fait refuser l'opération (`rejected`) : le module concerné n'est pas synchronisé tant qu'il n'est pas allégé.

Le détail technique figure dans [`docs/SYNC.md`](./docs/SYNC.md). Les tables PostgreSQL `evaluation_modules`, `evaluation_data`, `attendance`, `supervision_events` et `syllabus_chapters` restent inertes : la synchronisation utilise ses propres tables (`sync_modules`, `sync_changes`, `sync_operations`, `sync_conflicts`), toutes rattachées à `users.id`.

**Sauvegarde** : menu *Fichier → Sauvegarder mes données (JSON)*, puis *Restaurer une sauvegarde…*. C'est la seule protection contre la perte du stockage local, et le seul moyen de transférer des données d'un appareil à l'autre sans compte synchronisé.

---

## 3. Comment l'application est distribuée

| Canal | Réalité |
|---|---|
| **Web** | Next.js 15 déployé sur Vercel — l'application de référence |
| **Windows** | Electron qui **charge l'URL Vercel** dans une fenêtre ; ne fonctionne pas hors connexion |
| **Android** | Capacitor : une WebView qui **charge la même URL** ; l'APK ne contient pas l'application, seulement la coquille |

Conséquence pratique : une correction du code web est active dès le déploiement Vercel, sans reconstruire les applications Windows et Android. En revanche, les plugins natifs (enregistrement de fichiers) nécessitent, eux, une reconstruction.

---

## 4. Pile technique

| Couche | Technologie |
|---|---|
| Framework | Next.js 15.2.8 (App Router, `output: standalone`) |
| Langage | TypeScript 5, `strict: true` |
| UI | ShadCN/Radix + Tailwind CSS |
| PDF | jsPDF + jspdf-autotable |
| Excel | SheetJS (`xlsx`) — import uniquement |
| Base | Neon PostgreSQL (comptes uniquement) |
| Auth | bcrypt + JWT HS256 en cookie `httpOnly` |
| IA | Proxy BYOK vers RoutesMe, Groq, OpenRouter, Gemini, OpenAI, Mistral, CodeCraft |
| Desktop | Electron 33 |
| Mobile | Capacitor 8 + `@capacitor/filesystem`, `@capacitor/share` |

---

## 5. Démarrage

```bash
npm ci                    # installe le lockfile (Node 20 recommandé)
cp .env.example .env.local  # puis renseigner les variables
npm run dev               # http://localhost:3000
```

Variables indispensables pour l'authentification : `DATABASE_URL`, `JWT_SECRET`. Sans elles, l'application reste utilisable en **mode invité** (données locales uniquement).

| Commande | Effet |
|---|---|
| `npm run dev` | serveur de développement |
| `npm run build` / `npm start` | build et serveur de production |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run quality` | lint + typecheck |
| `npm run db:migrate` | applique les migrations de synchronisation |
| `npm run db:purge` | purge de rétention (conflits, tombstones, journal) |
| `npm run electron:build` | installeur Windows |
| `npx cap sync android` | synchronise les plugins Android |

---

## 6. Tests

La suite Cypress (`cypress/e2e/`, 8 fichiers) **n'est pas exploitable en l'état** : elle date de juin, décrit une interface qui a changé, contient des appels à `.or()` qui n'existe pas dans l'API Cypress, et n'est exécutée par aucun workflow. Un plan de remise en état est décrit dans le rapport d'audit.

Ce qui est réellement vérifié en intégration continue : `tsc --noEmit`, ESLint et `next build`.

---

## 7. Sécurité

Voir [`SECURITY.md`](./SECURITY.md) : gestion des secrets, signature Android, procédure de purge d'historique, traitement des données synchronisées.

Points à connaître :

- l'application fonctionne sans compte (mode invité) ; l'authentification ne protège pas les données locales ;
- `/api/ai` est protégée par contrôle d'origine et quota par IP, pas par session ; `REQUIRE_AUTH_FOR_AI=1` permet d'exiger une session ;
- l'assistant IA envoie le contexte du module (noms, notes, absences) au fournisseur choisi ;
- les jetons et clés stockés dans `localStorage` ne sont pas chiffrés ;
- `/api/sync/*` exige une session : l'identité vient du cookie JWT, jamais du corps de la requête, et chaque requête filtre sur `WHERE user_id` ;
- la synchronisation est opt-in, se désactive à la déconnexion et n'envoie jamais le PDF du canevas ;
- les journaux des routes de synchronisation ne contiennent ni document ni nom d'étudiant (vérifié par `tests/sync/logging.test.ts`).

---

## 8. Limites connues

- Synchronisation opt-in, limitée aux appareils d'un même compte ; pas de partage entre enseignants. Un appareil absent plus de 30 jours ne reçoit plus les suppressions (voir `docs/SYNC.md`).
- Le PV affiche les notes validées ; un étudiant sans résultat garde une case vide. Un résultat d'atelier porte sur le groupe évalué, pas sur chaque membre séparément.
- Le texte arabe du PV n'est pas rendu (police jsPDF sans glyphes arabes).
- Une note de matière classique n'est convertie que si elle a été saisie par étudiant ; une ancienne note globale n'est pas recopiée sur toute la classe.

---

## 9. Documentation

| Document | Contenu |
|---|---|
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | architecture réelle, flux, modèle de données, dette |
| [`SECURITY.md`](./SECURITY.md) | secrets, signature, purge d'historique, données synchronisées |
| [`docs/SYNC.md`](./docs/SYNC.md) | synchronisation multi-appareils : schéma, API, hors-ligne, conflits, rétention |
| [`CHANGELOG.md`](./CHANGELOG.md) | journal des modifications |
| [`CAHIER_DES_CHARGES.md`](./CAHIER_DES_CHARGES.md) | expression du besoin initial |

---

*Conçu par M. SADI — © 2025 GradeAssist.*
