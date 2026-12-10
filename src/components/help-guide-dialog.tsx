"use client";

import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertCircle,
  BookCopy,
  Calculator,
  CheckCircle2,
  Download,
  GraduationCap,
  HelpCircle,
  LineChart,
  Loader2,
  Map,
  RefreshCw,
  Settings,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { APP_VERSION } from "@/lib/app-version";

const sections = [
  {
    icon: BookCopy,
    title: "Créer un module",
    color: "text-primary",
    steps: [
      "Cliquez sur « Fichier → Nouveau Module » dans la barre du haut.",
      "Donnez un nom à la matière (ex : « Cours », « Cours et TD », « Atelier »).",
      "Choisissez le type : Atelier (évaluation par critères) ou Matière classique (CC + Examen).",
      "Cliquez sur « Créer ». Le module apparaît dans les onglets.",
      "Vous pouvez créer plusieurs modules (matières) et naviguer entre eux via les onglets en haut.",
    ],
  },
  {
    icon: Settings,
    title: "Remplir les informations",
    color: "text-blue-600",
    steps: [
      "Allez dans l'onglet « ⚙️ Informations » via la barre latérale.",
      "Renseignez l'université, l'établissement, le département et le niveau d'étude.",
      "Ajoutez les noms des étudiants (ou importez une liste Excel via le bouton d'import).",
      "Ajoutez les noms des enseignants (maximum 3).",
      "Uploadez le logo de l'université pour les exports PDF.",
      "Renseignez l'email de l'administration pour l'envoi des rapports.",
      "Pour activer l'assistant IA, choisissez un fournisseur (RoutesMe, Groq, Gemini…) et collez votre clé API dans la section « Assistant IA » — voir la section « Obtenir une clé API IA (gratuit) » ci-dessous.",
    ],
  },
  {
    icon: GraduationCap,
    title: "Évaluer les étudiants",
    color: "text-amber-600",
    steps: [
      "Onglet « 🎓 Évaluation » — saisissez les noms des étudiants à évaluer.",
      "Pour les Ateliers : attribuez une note (P, A, B+, etc.) à chaque critère de la grille.",
      "La note finale se calcule automatiquement (barre de progression circulaire).",
      "Pour les Matières classiques : saisissez la note CC et la note Examen, puis ajustez la pondération.",
      "Vous pouvez ajouter ou supprimer des critères d'évaluation personnalisés.",
      "Cliquez sur « Ajouter à la Synthèse et Réinitialiser » pour sauvegarder et passer à l'étudiant suivant.",
      "Le bouton « ✨ IA » génère des commentaires d'évaluation personnalisés (nécessite une clé API IA configurée).",
    ],
  },
  {
    icon: UserCheck,
    title: "Gérer les présences",
    color: "text-emerald-600",
    steps: [
      "Onglet « 👥 Présences » — cliquez sur « Registre de Présence ».",
      "Sélectionnez une date dans le calendrier.",
      "Pour chaque étudiant, choisissez un statut : Présent (P), Absent (A), Retard (R), Excusé (E).",
      "Les données sont sauvegardées automatiquement.",
      "Consultez les statistiques de présence (taux, nombre de séances).",
      "Exportez le rapport mensuel complet ou concis en PDF/CSV.",
      "Envoyez le rapport par email à l'administration (renseignez l'adresse dans Informations).",
    ],
  },
  {
    icon: BookCopy,
    title: "Suivre l'encadrement",
    color: "text-purple-600",
    steps: [
      "Onglet « 📖 Encadrement » — ajoutez les étudiants sous votre supervision.",
      "Pour chaque étudiant : nom, titre du mémoire, directeur, dates, avancement (%).",
      "Utilisez l'onglet « 📅 Agenda » pour planifier consultations et remises de chapitres.",
      "Utilisez l'onglet « ✉️ Messages » pour envoyer des emails au directeur de mémoire.",
      "L'avancement est suivi via une barre de progression et des badges de statut colorés.",
    ],
  },
  {
    icon: Map,
    title: "Suivre le canevas du cours",
    color: "text-teal-600",
    steps: [
      "Onglet « 🗺️ Canevas » — importez le PDF du canevas officiel de la matière.",
      "Ajoutez les chapitres et sous-chapitres du programme.",
      "Pour chaque chapitre, cliquez sur le badge de statut pour le faire évoluer : Non commencé → En cours → Terminé.",
      "Définissez les dates prévisionnelles (début/fin) pour chaque chapitre.",
      "Consultez le Planning prévisionnel pour une vue chronologique de l'avancement.",
      "L'aperçu PDF du canevas est affiché en bas de page pour consultation rapide.",
      "Utilisez la barre de recherche pour filtrer les chapitres par titre ou notes.",
    ],
  },
  {
    icon: Calculator,
    title: "Synthèse des évaluations",
    color: "text-rose-600",
    steps: [
      "Après avoir évalué un étudiant, cliquez sur « Ajouter à la Synthèse et Réinitialiser ».",
      "L'évaluation est sauvegardée et le formulaire se réinitialise pour le prochain étudiant.",
      "Exportez la synthèse complète (PDF ou CSV) avec tous les étudiants évalués.",
    ],
  },
  {
    icon: Download,
    title: "Exporter et imprimer",
    color: "text-cyan-600",
    steps: [
      "Export PDF individuel : la fiche d'évaluation d'un seul étudiant.",
      "Export CSV : tableau récapitulatif de toutes les évaluations.",
      "📥 PV des Notes : génère un PDF à en-tête officiel (liste des étudiants). Les colonnes de notes et de signature sont à compléter à la main avant diffusion.",
      "Les exports incluent le logo de l'université si vous l'avez uploardé.",
      "Pour les présences, exportez le registre mensuel en PDF ou envoyez-le par email.",
    ],
  },
  {
    icon: LineChart,
    title: "Consulter le Dashboard",
    color: "text-orange-600",
    steps: [
      "Onglet « 📊 Dashboard » — visualisez les statistiques globales du module.",
      "Consultez les métriques rapides : note moyenne, médiane, écart-type.",
      "Analysez la distribution des notes via l'histogramme.",
      "Visualisez le taux de présence par graphique circulaire (donut).",
      "Le profil compétences (radar chart) montre la performance par critère.",
      "Le classement des évaluations est trié par note décroissante.",
      "Des alertes automatiques signalent si le taux de présence est inférieur à 75%.",
    ],
  },
  {
    icon: Sparkles,
    title: "Assistant IA (multi-fournisseurs)",
    color: "text-violet-600",
    steps: [
      "Dans l'onglet Évaluation, cliquez sur « ✨ IA » pour ouvrir l'assistant.",
      "Choisissez une action rapide : Commentaires, Analyse des présences, Synthèse encadrement, Rapport mensuel, Aide au planning.",
      "L'assistant analyse les données du module et génère des réponses contextuelles en français.",
      "Vous pouvez aussi poser des questions libres sur vos données d'évaluation.",
      "⚠️ Nécessite une clé API IA : choisissez un fournisseur et collez votre clé dans Informations Générales → Assistant IA (RoutesMe et Groq offrent un accès gratuit).",
    ],
  },
  {
    icon: Sparkles,
    title: "Obtenir une clé API IA (gratuit)",
    color: "text-indigo-600",
    steps: [
      "GradeAssist supporte plusieurs fournisseurs IA : choisissez celui de votre choix dans Informations Générales → Assistant IA.",
      "🟢 RoutesMe (recommandé) : ouvrez https://routesme.online/, créez un compte et copiez votre clé API gratuite — accès gratuit avec quota quotidien, API compatible OpenAI.",
      "🟢 Groq Cloud : ouvrez https://console.groq.com/keys, connectez-vous (compte gratuit), cliquez sur « Create API Key », nommez-la (ex : « GradeAssist ») et copiez la clé — gratuit et très rapide.",
      "🟢 Google Gemini : ouvrez https://aistudio.google.com/apikey, connectez-vous avec votre compte Google, cliquez sur « Create API key » et copiez la clé — quota gratuit généreux.",
      "🟡 CodeCraft AI : ouvrez https://www.craftapi.com/dashboard/get-started, créez un compte et copiez votre clé API — endpoint compatible OpenAI (chat/completions), niveau gratuit 1M tokens/mois selon votre offre (à vérifier dans votre espace dashboard CodeCraft).",
      "Collez la clé dans le champ « Clé API » de la section Assistant IA (le lien vers la page de création s'affiche sous le champ).",
      "Le nom du modèle se remplit automatiquement — vous pouvez le personnaliser si votre fournisseur utilise un autre modèle.",
      "La clé est stockée localement dans votre navigateur (elle n'est utilisée que côté serveur pour appeler le fournisseur choisi, jamais stockée ailleurs).",
      "💡 RoutesMe et Groq offrent un accès gratuit quotidien — largement suffisant pour un usage universitaire.",
    ],
  },
  {
    icon: Download,
    title: "Sauvegarde et restauration",
    color: "text-sky-600",
    steps: [
      "Vos données sont enregistrées dans le stockage local de cet appareil, pas sur un serveur : elles ne suivent pas d'un appareil à l'autre et disparaissent si le cache du navigateur est vidé.",
      "Menu « Fichier » → « Sauvegarder mes données (JSON) » télécharge un fichier contenant tous vos modules : notes, présences, encadrement, canevas, tutorat.",
      "Conservez ce fichier hors de l'application (clé USB, espace personnel, Drive) et renouvelez la sauvegarde régulièrement.",
      "Menu « Fichier » → « Restaurer une sauvegarde… » réimporte un fichier. « Remplacer » écrase les modules chargés, « Ajouter » les conserve et place la sauvegarde à côté.",
      "Le pied de page affiche l'espace occupé. Si le quota du navigateur est atteint, un bandeau rouge apparaît : sauvegardez, puis allégez les logos et les PDF de canevas.",
      "La synchronisation automatique entre appareils n'existe pas : la sauvegarde par fichier est aujourd'hui le seul moyen de transférer vos données.",
    ],
  },
];

type UpdateStatus = "idle" | "checking" | "latest" | "available" | "error";

/** Compare deux versions « x.y.z » : 1 si a > b, -1 si a < b, 0 sinon. */
function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

/**
 * Force la mise à jour de l'application installée (PWA) : retire le service
 * worker et les caches, puis recharge pour récupérer la dernière version.
 * Sans cela, un appareil avec une ancienne version peut servir du code périmé.
 */
async function applyUpdate(): Promise<void> {
  try {
    if ("serviceWorker" in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
    }
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch {
    // On recharge quand même : le pire cas garde l'ancienne version.
  }
  window.location.reload();
}

export function HelpGuideDialog() {
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>("idle");
  const [latestVersion, setLatestVersion] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);

  const checkForUpdate = async () => {
    setUpdateStatus("checking");
    setLatestVersion(null);
    try {
      const response = await fetch(`/api/health?t=${Date.now()}`, {
        cache: "no-store",
      });
      // Un 503 (service dégradé) peut tout de même contenir « version » :
      // on lit le corps sans exiger un statut 200.
      let data: { version?: unknown } | null = null;
      try {
        data = (await response.json()) as { version?: unknown };
      } catch {
        data = null;
      }
      const latest =
        data && typeof data.version === "string" ? data.version : "";
      // Échec seulement si la réponse n'est pas OK et ne porte pas de version.
      if (!latest && !response.ok) throw new Error("health fetch failed");
      setLatestVersion(latest);
      // Une version « dev » ou inconnue ne permet pas de comparer.
      if (!latest || latest === "inconnue" || APP_VERSION === "dev") {
        setUpdateStatus("latest");
        return;
      }
      setUpdateStatus(
        compareVersions(latest, APP_VERSION) > 0 ? "available" : "latest"
      );
    } catch {
      setUpdateStatus("error");
    }
  };

  const handleUpdate = async () => {
    setUpdating(true);
    await applyUpdate();
  };

  return (
    <Dialog>
      <DialogTrigger asChild>
        <button className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm text-white/70 hover:text-white hover:bg-white/10 transition-colors">
          <HelpCircle className="h-4 w-4" />
          <span className="hidden sm:inline">Aide</span>
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <div className="h-8 w-8 rounded-lg bg-primary flex items-center justify-center">
              <HelpCircle className="h-4 w-4 text-primary-foreground" />
            </div>
            Notice d&apos;utilisation
          </DialogTitle>
          <DialogDescription>
            Guide complet pour utiliser GradeAssist — application d&apos;évaluation académique.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 mt-4">
          {/* Quick start */}
          <div className="rounded-xl bg-primary/5 border border-primary/10 p-4">
            <h3 className="text-sm font-bold text-primary mb-2 flex items-center gap-2">
              🚀 Démarrage rapide
            </h3>
            <ol className="text-sm text-foreground/80 space-y-1.5 list-decimal list-inside">
              <li>Remplissez les <strong>Informations Générales</strong> (université, département, étudiants).</li>
              <li>Passez à l&apos;onglet <strong>Évaluation</strong> pour noter les étudiants.</li>
              <li>Utilisez <strong>Présences</strong> pour suivre les absences.</li>
              <li>Utilisez <strong>Encadrement</strong> pour gérer les mémoires.</li>
              <li>Importez le <strong>Canevas</strong> officiel et suivez l&apos;avancement des cours.</li>
              <li>Consultez le <strong>Dashboard</strong> pour les statistiques et graphiques.</li>
              <li><strong>Exportez</strong> vos rapports en PDF, CSV ou envoyez-les par email.</li>
            </ol>
          </div>

          {/* Detailed sections */}
          {sections.map((section, idx) => {
            const Icon = section.icon;
            return (
              <div key={idx} className="border rounded-xl overflow-hidden">
                <div className="flex items-center gap-2.5 px-4 py-3 bg-muted/30 border-b">
                  <Icon className={cn("h-4 w-4 shrink-0", section.color)} />
                  <h3 className="text-sm font-bold">{section.title}</h3>
                </div>
                <div className="px-4 py-3">
                  <ol className="text-sm text-foreground/80 space-y-1.5">
                    {section.steps.map((step, si) => (
                      <li key={si} className="flex items-start gap-2">
                        <span className="h-5 w-5 rounded-full bg-muted flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5">
                          {si + 1}
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            );
          })}

          {/* Tips */}
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 dark:bg-amber-950/20 dark:border-amber-800/30">
            <h3 className="text-sm font-bold text-amber-700 dark:text-amber-400 mb-2 flex items-center gap-2">
              💡 Astuces
            </h3>
            <ul className="text-sm text-foreground/80 space-y-1.5">
              <li className="flex items-start gap-2">
                <span>•</span>
                <span>Les données sont sauvegardées <strong>automatiquement</strong> dans votre navigateur. Aucune connexion internet n&apos;est requise pour le fonctionnement de base.</span>
              </li>
              <li className="flex items-start gap-2">
                <span>•</span>
                <span>Vous pouvez créer <strong>plusieurs modules</strong> (matières) et naviguer entre eux via les onglets en haut.</span>
              </li>
              <li className="flex items-start gap-2">
                <span>•</span>
                <span>Le bouton <strong>« Ajouter à la Synthèse »</strong> sauvegarde une évaluation et réinitialise le formulaire pour le prochain étudiant.</span>
              </li>
              <li className="flex items-start gap-2">
                <span>•</span>
                <span>Pour envoyer un rapport par email, renseignez d&apos;abord l&apos;adresse email de l&apos;administration dans l&apos;onglet Informations.</span>
              </li>
              <li className="flex items-start gap-2">
                <span>•</span>
                <span>Les exports PDF incluent le logo de l&apos;université si vous l&apos;avez uploardé dans Informations Générales.</span>
              </li>
              <li className="flex items-start gap-2">
                <span>•</span>
                <span>Vos données restent sur cet appareil. Utilisez <strong>Fichier → Sauvegarder mes données (JSON)</strong> pour en conserver une copie hors de l&apos;application.</span>
              </li>
              <li className="flex items-start gap-2">
                <span>•</span>
                <span>L&apos;<strong>Assistant IA</strong> génère des commentaires et analyses contextuelles — choisissez un fournisseur (RoutesMe, Groq…) et collez votre clé API dans Informations pour l&apos;activer.</span>
              </li>
            </ul>
          </div>

          {/* Keyboard shortcuts */}
          <div className="rounded-xl border p-4">
            <h3 className="text-sm font-bold mb-2 flex items-center gap-2">
              ⌨️ Raccourcis
            </h3>
            <div className="grid grid-cols-2 gap-2 text-sm text-foreground/80">
              <div className="flex items-center gap-2">
                <kbd className="px-1.5 py-0.5 rounded bg-muted border text-xs font-mono">Fichier</kbd>
                <span>Créer / supprimer / sauvegarder</span>
              </div>
              <div className="flex items-center gap-2">
                <kbd className="px-1.5 py-0.5 rounded bg-muted border text-xs font-mono">Sidebar</kbd>
                <span>Naviguer entre les onglets</span>
              </div>
              <div className="flex items-center gap-2">
                <kbd className="px-1.5 py-0.5 rounded bg-muted border text-xs font-mono">Export</kbd>
                <span>PDF / CSV / PV</span>
              </div>
              <div className="flex items-center gap-2">
                <kbd className="px-1.5 py-0.5 rounded bg-muted border text-xs font-mono">Email</kbd>
                <span>Envoyer rapport via mailto:</span>
              </div>
              <div className="flex items-center gap-2">
                <kbd className="px-1.5 py-0.5 rounded bg-muted border text-xs font-mono">✨ IA</kbd>
                <span>Assistant IA contextualisé</span>
              </div>
              <div className="flex items-center gap-2">
                <kbd className="px-1.5 py-0.5 rounded bg-muted border text-xs font-mono">Sauvegarde</kbd>
                <span>Exporter / restaurer un fichier JSON</span>
              </div>
            </div>
          </div>

          {/* Mise à jour */}
          <div className="rounded-xl border p-4">
            <h3 className="text-sm font-bold mb-2 flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-primary" />
              Mise à jour
            </h3>
            <p className="text-sm text-foreground/80">
              Version installée : <strong>v{APP_VERSION}</strong>
            </p>

            {latestVersion && updateStatus !== "latest" && (
              <p className="text-sm text-foreground/80 mt-1">
                Dernière version disponible : <strong>v{latestVersion}</strong>
              </p>
            )}

            {updateStatus === "latest" && (
              <p className="text-sm text-emerald-600 dark:text-emerald-400 mt-1 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4" />
                Vous avez la dernière version.
              </p>
            )}

            {updateStatus === "available" && (
              <p className="text-sm text-amber-600 dark:text-amber-400 mt-1 flex items-center gap-1.5">
                <AlertCircle className="h-4 w-4" />
                Une nouvelle version est disponible.
              </p>
            )}

            {updateStatus === "error" && (
              <p className="text-sm text-destructive mt-1 flex items-center gap-1.5">
                <AlertCircle className="h-4 w-4" />
                Vérification impossible. Réessayez plus tard.
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 mt-3">
              <button
                onClick={checkForUpdate}
                disabled={updateStatus === "checking" || updating}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-sm font-medium hover:bg-muted transition-colors disabled:opacity-60"
              >
                {updateStatus === "checking" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                Vérifier les mises à jour
              </button>

              {updateStatus === "available" && (
                <button
                  onClick={handleUpdate}
                  disabled={updating}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-60"
                >
                  {updating ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  Mettre à jour maintenant
                </button>
              )}
            </div>

            <p className="text-xs text-muted-foreground mt-2">
              La mise à jour recharge l&apos;application avec la dernière
              version. Vos données locales sont conservées.
            </p>
          </div>

          {/* Version info */}
          <div className="text-center text-xs text-muted-foreground pt-2 border-t">
            <p>GradeAssist v{APP_VERSION} — Application d&apos;évaluation académique</p>
            <p className="mt-0.5">Données locales · Assistant IA · Conçu par M.SADI</p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
