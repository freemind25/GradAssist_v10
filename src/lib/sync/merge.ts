/**
 * Fusion à trois voies d'un document `EvaluationModule` (DÉCISION 3 — option A).
 *
 * Fonctions pures, sans réseau ni DOM : testables isolément et utilisées telles
 * quelles côté serveur (`push`) puis côté client (`pull`).
 *
 * Règle, champ par champ, avec B = base, L = local, S = serveur :
 *   1. L == S            → conserver cette valeur ;
 *   2. L == B            → prendre S (seul le serveur a changé) ;
 *   3. S == B            → prendre L (seul le local a changé) ;
 *   4. sinon             → conflit : dernière écriture gagne (`preferLocal`),
 *                          le champ conflictuel est signalé à l'appelant.
 *
 * Cas particuliers :
 *   - objets imbriqués → fusion récursive ;
 *   - tableaux d'objets portant un `id` → union par `id`, puis fusion de
 *     l'élément en cas de modification des deux côtés ;
 *   - autres tableaux (noms d'étudiants, d'enseignants) → union ordonnée sans
 *     doublon exact, local d'abord.
 */

const MISSING = Symbol('missing');

type JsonObject = Record<string, unknown>;

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasKey(object: JsonObject, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

/** Égalité JSON structurelle, indépendante de l'ordre des clés. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => deepEqual(item, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((key) => hasKey(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}

function isIdObject(value: unknown): value is JsonObject & { id: string } {
  return isPlainObject(value) && typeof value.id === 'string' && value.id.length > 0;
}

interface MergeState {
  conflicts: string[];
  preferLocal: boolean;
}

function mergeValue(
  base: unknown,
  local: unknown,
  server: unknown,
  path: string,
  state: MergeState
): unknown {
  if (deepEqual(local, server)) return local;
  if (base !== MISSING && deepEqual(local, base)) return server;
  if (base !== MISSING && deepEqual(server, base)) return local;

  if (isPlainObject(local) && isPlainObject(server)) {
    const baseObject = isPlainObject(base) ? base : undefined;
    return mergeObjects(baseObject, local, server, path, state);
  }

  if (Array.isArray(local) && Array.isArray(server)) {
    const baseArray = Array.isArray(base) ? base : undefined;
    return mergeArrays(baseArray, local, server, path, state);
  }

  // Conflit réel : arbitrage « dernière écriture gagne ».
  state.conflicts.push(path || 'document');
  return state.preferLocal ? local : server;
}

function mergeObjects(
  base: JsonObject | undefined,
  local: JsonObject,
  server: JsonObject,
  path: string,
  state: MergeState
): JsonObject {
  const result: JsonObject = {};
  const keys = new Set([...Object.keys(local), ...Object.keys(server)]);

  for (const key of keys) {
    const childPath = path ? `${path}.${key}` : key;
    const hasLocal = hasKey(local, key);
    const hasServer = hasKey(server, key);
    const hasBase = Boolean(base && hasKey(base, key));

    const localValue = hasLocal ? local[key] : MISSING;
    const serverValue = hasServer ? server[key] : MISSING;
    const baseValue = hasBase ? (base as JsonObject)[key] : MISSING;

    // Clé absente côté serveur : ajout local, ou suppression côté serveur.
    if (serverValue === MISSING) {
      if (!hasLocal) continue;
      if (hasBase) {
        // Le serveur a supprimé la clé : acceptée si le local n'y a pas touché.
        if (deepEqual(localValue, baseValue)) continue;
        state.conflicts.push(childPath);
        if (!state.preferLocal) continue;
      }
      result[key] = localValue;
      continue;
    }

    // Clé absente côté local : ajout serveur, ou suppression locale.
    if (localValue === MISSING) {
      if (hasBase) {
        if (deepEqual(serverValue, baseValue)) continue;
        state.conflicts.push(childPath);
        if (state.preferLocal) continue;
      }
      result[key] = serverValue;
      continue;
    }

    const merged = mergeValue(
      baseValue,
      localValue,
      serverValue,
      childPath,
      state
    );

    // Une valeur absente des deux côtés disparaît de la sortie.
    if (merged !== MISSING && merged !== undefined) {
      result[key] = merged;
    }
  }

  return result;
}

function mergeArrays(
  base: unknown[] | undefined,
  local: unknown[],
  server: unknown[],
  path: string,
  state: MergeState
): unknown[] {
  const idAware =
    [...local, ...server].every(isIdObject) && local.length + server.length > 0;

  if (idAware) {
    const baseById = new Map<string, unknown>();
    for (const item of base ?? []) {
      if (isIdObject(item)) baseById.set(item.id, item);
    }
    const serverById = new Map<string, unknown>();
    for (const item of server) {
      if (isIdObject(item)) serverById.set(item.id, item);
    }
    const localById = new Map<string, unknown>();
    for (const item of local) {
      if (isIdObject(item)) localById.set(item.id, item);
    }

    const result: unknown[] = [];
    const seen = new Set<string>();

    for (const item of local) {
      if (!isIdObject(item)) {
        result.push(item);
        continue;
      }
      const baseItem = baseById.get(item.id);

      // Élément présent seulement localement : ajout, ou suppression serveur.
      if (!serverById.has(item.id)) {
        if (baseItem !== undefined) {
          if (deepEqual(item, baseItem)) continue;
          state.conflicts.push(`${path}.${item.id}`);
          if (!state.preferLocal) continue;
        }
        result.push(item);
        seen.add(item.id);
        continue;
      }

      const merged = mergeValue(
        baseItem === undefined ? MISSING : baseItem,
        item,
        serverById.get(item.id),
        `${path}.${item.id}`,
        state
      );
      if (merged !== MISSING && merged !== undefined) {
        result.push(merged);
        seen.add(item.id);
      }
    }

    for (const item of server) {
      if (!isIdObject(item)) {
        result.push(item);
        continue;
      }
      if (seen.has(item.id)) continue;

      // Élément présent seulement côté serveur : ajout, ou suppression locale.
      const baseItem = baseById.get(item.id);
      if (localById.get(item.id) === undefined && baseItem !== undefined) {
        if (deepEqual(item, baseItem)) continue;
        state.conflicts.push(`${path}.${item.id}`);
        if (state.preferLocal) continue;
      }
      result.push(item);
    }

    return result;
  }

  // Union ordonnée sans doublon exact (noms d'étudiants, d'enseignants…).
  const result: unknown[] = [];
  for (const item of [...local, ...server]) {
    if (isPlainObject(item) || Array.isArray(item)) {
      // Structure non identifiable : pas d'union fiable → arbitrage LWW.
      state.conflicts.push(path || 'document');
      return state.preferLocal ? local : server;
    }
    if (!result.some((existing) => deepEqual(existing, item))) {
      result.push(item);
    }
  }
  return result;
}

export interface MergeModuleInput {
  /** Document à la révision de base du client, ou `null` s'il est inconnu. */
  base: unknown | null;
  /** Document envoyé par le client. */
  local: unknown;
  /** Document actuellement stocké côté serveur. */
  server: unknown;
  /** Vrai si l'écriture locale est la plus récente (arbitrage LWW). */
  preferLocal: boolean;
}

export interface MergeModuleOutcome<T = ModuleDocumentShape> {
  document: T;
  /** Chemins des champs arbitrés (vide si fusion sans conflit). */
  conflicts: string[];
}

export interface ModuleDocumentShape {
  id: string;
  name: string;
  type: string;
  evaluationData: Record<string, unknown>;
}

/**
 * Fusionne le document local et le document serveur à partir de la base.
 * Si le résultat n'est pas un objet exploitable, le serveur gagne.
 */
export function mergeModuleDocument<T extends ModuleDocumentShape>(
  input: MergeModuleInput
): MergeModuleOutcome<T> {
  const state: MergeState = { conflicts: [], preferLocal: input.preferLocal };

  const merged = mergeValue(
    input.base === null || input.base === undefined ? MISSING : input.base,
    input.local,
    input.server,
    '',
    state
  );

  if (!isPlainObject(merged) || typeof merged.id !== 'string') {
    return {
      document: input.server as T,
      conflicts: state.conflicts.length > 0 ? state.conflicts : ['document'],
    };
  }

  return { document: merged as T, conflicts: state.conflicts };
}
