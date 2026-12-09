/**
 * Nettoyage d'un document avant synchronisation.
 *
 * Extrait de `service.ts` pour être utilisable côté client : le client doit
 * envoyer exactement ce que le serveur stockera, sinon la comparaison
 * « local == base » (qui décide s'il reste quelque chose à envoyer) serait
 * faussée par les champs volontairement tenus hors synchronisation.
 *
 * DÉCISION 4 (option A) : le PDF du canevas ne quitte jamais l'appareil,
 * seul son nom est synchronisé.
 */

import type { ModuleDocument } from './types';

/** Retire du document les champs qui restent strictement locaux. */
export function sanitizeForSync(document: ModuleDocument): ModuleDocument {
  const clone = structuredClone(document) as ModuleDocument;
  const evaluationData = clone.evaluationData as Record<string, unknown>;
  const syllabus = evaluationData?.syllabus;
  if (syllabus && typeof syllabus === 'object' && !Array.isArray(syllabus)) {
    (syllabus as Record<string, unknown>).pdfDataUrl = null;
  }
  return clone;
}

/** Taille UTF-8 du document sérialisé (identique en Node et dans le navigateur). */
export function moduleBytes(document: ModuleDocument): number {
  return new TextEncoder().encode(JSON.stringify(document)).length;
}
