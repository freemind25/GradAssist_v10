-- =========================================================================
-- 002_sync_retention.sql — Index des purges de rétention (phase P4)
--
-- Appliqué par `npm run db:migrate`. Aucune colonne n'est modifiée : seuls
-- des index sont ajoutés pour que `scripts/purge-sync.mjs` ne balaie pas les
-- tables entières à chaque exécution.
--
-- La purge elle-même reste un script (`npm run db:purge`) : elle ne modifie
-- jamais le schéma, se relance sans effet sur une base déjà purgée, et ne
-- supprime aucune ligne qu'un client peut encore légitimement lire.
-- =========================================================================

-- 1. Conflits archivés : purge globale par ancienneté (`created_at < cutoff`).
--    L'index existant `(user_id, created_at DESC)` ne sert pas une condition
--    sans `user_id`.
CREATE INDEX IF NOT EXISTS idx_sync_conflicts_created_at
  ON sync_conflicts (created_at);

-- 2. Tombstones : index partiel, seules les lignes supprimées sont purgées.
CREATE INDEX IF NOT EXISTS idx_sync_modules_deleted_at
  ON sync_modules (deleted_at)
  WHERE deleted_at IS NOT NULL;

-- 3. Journal des changements : purge par ancienneté, et plafond par compte
--    (`(user_id, seq)` est déjà indexé par idx_sync_changes_user_seq).
CREATE INDEX IF NOT EXISTS idx_sync_changes_changed_at
  ON sync_changes (changed_at);
