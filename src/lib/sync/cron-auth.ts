/**
 * Vérification du jeton de cron — GradeAssist.
 *
 * Séparé de la route : Next.js n'accepte que des exports de handlers dans un
 * fichier `route.ts`, pas une fonction utilitaire.
 */

/** Compare l'en-tête d'autorisation au secret attendu. */
export function isCronAuthorized(
  authorization: string | null,
  secret: string | undefined
): boolean {
  if (!secret) return false;
  return authorization === `Bearer ${secret}`;
}
