/**
 * Consentement au stockage côté serveur (DÉCISION 2, option A).
 *
 * Aucun envoi n'a lieu tant que l'enseignant n'a pas accepté : le client de
 * synchronisation est branché, la file hors ligne se remplit, mais la
 * poussée attend l'accord. Le bandeau qui recueille cet accord relève de P3 ;
 * ce module en est la seule source de vérité.
 */

export const SYNC_CONSENT_KEY = 'gradeAssist_syncConsent';

export function hasSyncConsent(): boolean {
  try {
    return localStorage.getItem(SYNC_CONSENT_KEY) === 'granted';
  } catch {
    return false;
  }
}

export function setSyncConsent(granted: boolean): void {
  try {
    if (granted) localStorage.setItem(SYNC_CONSENT_KEY, 'granted');
    else localStorage.removeItem(SYNC_CONSENT_KEY);
  } catch (error) {
    console.error('Consentement de synchronisation non enregistré :', error);
  }
}
