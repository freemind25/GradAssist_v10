/**
 * Préférences utilisateur persistantes en sessionStorage.
 *
 * Mémorise le thème (sombre/clair) et la taille de texte préférée.
 * Les préférences sont vidées à la fin de la session (au fermeture d'onglet/rechargement).
 */

const PREFERENCES_KEY = "gradeAssist_userPreferences";

export interface UserPreferences {
  /** Thème : "light" | "dark" | "system" (suivre prefers-color-scheme) */
  theme: "light" | "dark" | "system";
  /** Taille de texte en rem : 1rem = 16px, par défaut 1rem */
  fontSizeRem: number;
}

/** Charger les préférences depuis sessionStorage (ou valeurs par défaut) */
export function loadUserPreferences(): UserPreferences {
  if (typeof window === "undefined") {
    return { theme: "system", fontSizeRem: 1 };
  }
  try {
    const stored = sessionStorage.getItem(PREFERENCES_KEY);
    if (stored) {
      return JSON.parse(stored);
    }
  } catch {
    // Storage indisponible : retour par défaut
  }
  return { theme: "system", fontSizeRem: 1 };
}

/** Enregistrer les préférences en sessionStorage */
export function saveUserPreferences(prefs: UserPreferences): void {
  try {
    sessionStorage.setItem(PREFERENCES_KEY, JSON.stringify(prefs));
  } catch {
    // Storage plein ou indisponible : silencieux
  }
}

/** Appliquer le thème au document HTML */
export function applyTheme(preferences: UserPreferences): void {
  if (typeof window === "undefined") return;

  const html = document.documentElement;
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;

  let theme: "light" | "dark" | "system";
  if (preferences.theme === "system") {
    theme = systemDark ? "dark" : "light";
  } else {
    theme = preferences.theme;
  }

  // Mise à jour de la classe root pour les variables CSS
  html.dataset.theme = theme;

  // Mise à jour de la taille de texte
  const baseSize = preferences.fontSizeRem * 16; // en pixels
  html.style.fontSize = `${baseSize}px`;
}