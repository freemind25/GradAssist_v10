import { beforeEach, describe, expect, it } from 'vitest';

import {
  LOCALSTORAGE_ACTIVE_MODULE_ID_KEY,
  LOCALSTORAGE_MODULES_KEY,
  LOCALSTORAGE_VERSION_KEY,
  loadStoredState,
} from '@/lib/module-store';

/** localStorage minimal en mémoire pour l'environnement Node des tests. */
class MemoryStorage {
  private store = new Map<string, string>();
  getItem(key: string) {
    return this.store.has(key) ? (this.store.get(key) as string) : null;
  }
  setItem(key: string, value: string) {
    this.store.set(key, String(value));
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  clear() {
    this.store.clear();
  }
  key(index: number) {
    return Array.from(this.store.keys())[index] ?? null;
  }
  get length() {
    return this.store.size;
  }
}

function storedModule(name: string, evaluationData: Record<string, unknown> = {}) {
  return { id: `m_${name}`, name, type: 'atelier', evaluationData };
}

describe('migration de version — conservation des données', () => {
  beforeEach(() => {
    (globalThis as unknown as { localStorage: MemoryStorage }).localStorage =
      new MemoryStorage();
  });

  it("conserve un ancien module par défaut qui porte des données", () => {
    const filled = storedModule('Cours', {
      studentNames: ['Alice', 'Bob'],
      selectedGrades: { oral: '4' },
    });
    localStorage.setItem(LOCALSTORAGE_MODULES_KEY, JSON.stringify([filled]));
    localStorage.setItem(LOCALSTORAGE_ACTIVE_MODULE_ID_KEY, JSON.stringify(filled.id));
    localStorage.setItem(LOCALSTORAGE_VERSION_KEY, '2.0.0');

    const { modules } = loadStoredState('2.9.13');

    expect(modules).toHaveLength(1);
    expect(modules[0].id).toBe(filled.id);
    expect(modules[0].evaluationData.studentNames).toEqual(['Alice', 'Bob']);
    expect(modules[0].evaluationData.selectedGrades).toEqual({ oral: '4' });
  });

  it('remplace un ancien module par défaut vide', () => {
    const empty = storedModule('Cours', {
      studentNames: [],
      selectedGrades: {},
      attendance: {},
    });
    localStorage.setItem(LOCALSTORAGE_MODULES_KEY, JSON.stringify([empty]));
    localStorage.setItem(LOCALSTORAGE_VERSION_KEY, '2.0.0');

    const { modules } = loadStoredState('2.9.13');

    expect(modules).toHaveLength(1);
    expect(modules[0].name).toBe('Nouvelle matière');
  });

  it('conserve un module personnalisé quel que soit son contenu', () => {
    const custom = storedModule('Algorithmique', { studentNames: [] });
    localStorage.setItem(LOCALSTORAGE_MODULES_KEY, JSON.stringify([custom]));
    localStorage.setItem(LOCALSTORAGE_VERSION_KEY, '1.0.0');

    const { modules } = loadStoredState('2.9.13');

    expect(modules[0].name).toBe('Algorithmique');
  });
});
