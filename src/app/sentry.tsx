"use client";

// Sentry initialization for Next.js App Router.
// Le DSN est lu depuis NEXT_PUBLIC_SENTRY_DSN (définie par l'utilisateur
// dans les variables d'environnement du projet, ex: sur Vercel ou en local
// via .env.local). Le préfixe NEXT_PUBLIC_ permet au SDK côté client
// d'accéder à la variable ; côté serveur, on lit directement
// process.env.SENTRY_DSN si elle n'a pas le préfixe.

import * as Sentry from "@sentry/nextjs";

// Si le DSN n'est pas défini, Sentry ne fait rien (pas d'erreur, pas de
// configuration publique) : l'app fonctionne sans Sentry jusqu'à ce que
// l'utilisateur fournisse sa clé.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    // DSN publique — elle n'autorise que l'envoi d'événements, pas la
    // lecture/modification de vos données. Ne la commitez jamais.
    dsn,

    // Pour ne pas saturer le tableau de bord avec des erreurs connues
    // du framework Next.js (build errors, etc.).
    ignoreErrors: [],
  });
}

export default Sentry;