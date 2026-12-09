"use client";

/**
 * Cycle de vie de la synchronisation côté React (P3).
 *
 * Le hook possède le client (file IndexedDB, transport HTTP), le consentement,
 * le sondage et l'état affiché. L'écran ne fournit que les modules courants et
 * la fonction qui applique un document venu du serveur, ce qui garde le client
 * testable en Node et évite de recréer un client à chaque frappe.
 *
 * Aucun envoi avant l'accord de l'enseignant (DÉCISION 2) : la file se remplit,
 * le sondage démarre à l'acceptation et déclenche aussitôt un premier cycle.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import {
  createHttpTransport,
  createSyncClient,
  SYNC_POLL_MS,
  type SyncClient,
  type SyncableModule,
} from './client';
import { hasSyncConsent, setSyncConsent } from './consent';
import { createSyncStorage } from './outbox';
import {
  buildSyncStatus,
  describeSyncError,
  type SyncErrorView,
  type SyncStatusView,
} from './status';
import type { ModuleDocument } from './types';

export interface UseSyncOptions {
  /** L'état local est chargé : le stockage peut être ouvert. */
  enabled: boolean;
  /** Modules courants, lus par les callbacks du client. */
  modules: readonly SyncableModule[];
  /** Applique un document distant, ou retire un module supprimé ailleurs. */
  applyRemote: (moduleId: string, document: ModuleDocument | null) => void;
}

export interface SyncController {
  /** État prêt à afficher (indicateur et bandeau). */
  status: SyncStatusView;
  /** L'enseignant a accepté le stockage côté serveur. */
  consent: boolean;
  /** Le client est créé et son stockage ouvert. */
  ready: boolean;
  /** `false` : file en mémoire, perdue au rechargement. */
  persistent: boolean;
  /** Recueille l'accord puis lance le premier cycle. */
  grantConsent: () => void;
  /** Nouvelle tentative immédiate (bouton « Réessayer »). */
  retry: () => void;
  /** Enregistre les modules locaux dans la file hors ligne. */
  noteModules: (modules: readonly SyncableModule[]) => void;
  /** Tombstone : suppression locale à propager aux autres appareils. */
  noteDeleted: (moduleId: string) => void;
  /** Déconnexion : purge la file et l'état de synchronisation locaux. */
  reset: () => void;
}

export function useSync(options: UseSyncOptions): SyncController {
  const { enabled, modules, applyRemote } = options;

  const [consent, setConsent] = useState(false);
  const [ready, setReady] = useState(false);
  const [persistent, setPersistent] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [pending, setPending] = useState(0);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [error, setError] = useState<SyncErrorView | null>(null);

  const clientRef = useRef<SyncClient | null>(null);
  const modulesRef = useRef<readonly SyncableModule[]>(modules);
  const applyRef = useRef(applyRemote);

  useEffect(() => {
    modulesRef.current = modules;
  }, [modules]);

  useEffect(() => {
    applyRef.current = applyRemote;
  }, [applyRemote]);

  // Le consentement vit dans `localStorage` : lecture après le montage, pour ne
  // pas diverger du rendu serveur.
  useEffect(() => {
    setConsent(hasSyncConsent());
  }, []);

  // Un seul client par session : l'écriture distante repasse par `applyRemote`,
  // donc par l'état React de l'écran.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    void (async () => {
      const storage = await createSyncStorage();
      if (cancelled) return;

      clientRef.current = createSyncClient({
        transport: createHttpTransport(),
        outbox: storage.outbox,
        meta: storage.meta,
        local: {
          read: (moduleId) =>
            (modulesRef.current.find((item) => item.id === moduleId) as
              | ModuleDocument
              | undefined) ?? null,
          write: (moduleId, document) => applyRef.current(moduleId, document),
        },
      });

      setPersistent(storage.persistent);
      // Une lecture d'état qui échoue ne doit pas laisser la pastille sur
      // « Préparation… » indéfiniment : le client existe déjà, on affiche
      // l'état par défaut et la synchronisation reprend au prochain cycle.
      try {
        setPending(await storage.outbox.count());
        setLastSyncAt((await storage.meta.load()).lastSyncAt);
      } catch (error) {
        console.warn(
          'Synchronisation : état local illisible, valeurs par défaut.',
          error instanceof Error ? error.message : error
        );
      }
      if (!cancelled) setReady(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const refreshPending = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    try {
      setPending(await client.pendingCount());
    } catch {
      // Stockage indisponible : l'indicateur garde sa dernière valeur connue.
    }
  }, []);

  const runCycle = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;

    setSyncing(true);
    try {
      await client.syncWithRetry();
      setError(null);
      setLastSyncAt(new Date().toISOString());
    } catch (cause) {
      // Le cycle suivant réessaiera : l'erreur n'arrête pas le sondage.
      setError(describeSyncError(cause));
    } finally {
      setSyncing(false);
      await refreshPending();
    }
  }, [refreshPending]);

  // Sondage seulement après l'accord : `consent` qui passe à `true` déclenche
  // le premier cycle, puis le rythme régulier et les réveils du navigateur.
  useEffect(() => {
    if (!ready || !consent) return;

    void runCycle();
    const timer = setInterval(() => {
      void runCycle();
    }, SYNC_POLL_MS);
    const onWake = () => {
      void runCycle();
    };
    window.addEventListener('online', onWake);
    window.addEventListener('focus', onWake);

    return () => {
      clearInterval(timer);
      window.removeEventListener('online', onWake);
      window.removeEventListener('focus', onWake);
    };
  }, [ready, consent, runCycle]);

  const grantConsent = useCallback(() => {
    setSyncConsent(true);
    setConsent(true);
    setError(null);
    // Si le client est déjà prêt, le sondage démarre ici ; un envoi explicite
    // couvre le cas où l'effet ne se rejoue pas (double clic).
    void runCycle();
  }, [runCycle]);

  const retry = useCallback(() => {
    void runCycle();
  }, [runCycle]);

  const noteModules = useCallback(
    (list: readonly SyncableModule[]) => {
      const client = clientRef.current;
      if (!client) return;
      // La file se remplit même sans consentement : rien n'est envoyé tant que
      // l'enseignant n'a pas accepté.
      void client
        .noteLocalModules(list)
        .then(refreshPending)
        .catch(() => {
          // Une écriture locale ratée ne doit pas interrompre la saisie.
        });
    },
    [refreshPending]
  );

  const noteDeleted = useCallback(
    (moduleId: string) => {
      const client = clientRef.current;
      if (!client) return;
      void client
        .noteModuleDeleted(moduleId)
        .then(refreshPending)
        .catch(() => {
          // Même règle : la suppression locale est déjà appliquée à l'écran.
        });
    },
    [refreshPending]
  );

  const reset = useCallback(() => {
    const client = clientRef.current;
    // Un autre compte ne doit hériter ni de la file ni de l'accord précédent.
    setSyncConsent(false);
    setConsent(false);
    setError(null);
    setLastSyncAt(null);
    setPending(0);
    setSyncing(false);
    if (client) {
      void client.reset().catch(() => {
        // Base déjà fermée : la file n'existe plus de toute façon.
      });
    }
  }, []);

  const status = buildSyncStatus({
    consent,
    ready,
    persistent,
    syncing,
    pending,
    lastSyncAt,
    error,
  });

  return {
    status,
    consent,
    ready,
    persistent,
    grantConsent,
    retry,
    noteModules,
    noteDeleted,
    reset,
  };
}
