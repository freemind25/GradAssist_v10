/**
 * Mise en forme et comparaison des noms d'étudiants.
 */

/** Clé de comparaison : espaces réduits, casse ignorée. */
export function normalizeStudentName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Découpe un nom saisi « NOM Prénom(s) » pour le PV.
 * Le premier mot va dans « Nom », en majuscules, même s'il est seul.
 */
export function splitStudentName(name: string): { nom: string; prenom: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { nom: '', prenom: '' };
  return {
    nom: parts[0].toUpperCase(),
    prenom: parts.slice(1).join(' '),
  };
}
