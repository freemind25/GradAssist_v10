-- =========================================================================
-- 001_sync.sql — Schéma de synchronisation multi-appareils (phase P0)
--
-- Appliqué par `npm run db:migrate` (scripts/migrate.mjs).
--
-- Ce fichier n'altère AUCUNE table existante : `evaluation_modules`,
-- `evaluation_data`, `attendance`, `supervision_events` et
-- `syllabus_chapters` restent telles quelles (elles ne sont jamais
-- alimentées et n'ont pas de propriétaire).
--
-- Contrainte du lanceur : les instructions sont séparées par `;` et les
-- commentaires `--` sont retirés. Ne pas y mettre de corps `$$ … $$`.
-- =========================================================================

-- 1. Modules synchronisés : un document JSONB par (utilisateur, module).
--    `revision` est un compteur monotone par module, incrémenté à chaque
--    écriture acceptée. `deleted_at` porte le tombstone (30 jours, DÉCISION 7).
CREATE TABLE IF NOT EXISTS sync_modules (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module_id         TEXT NOT NULL,
  revision          BIGINT NOT NULL DEFAULT 1,
  payload           JSONB NOT NULL,
  client_updated_at TIMESTAMPTZ NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_device_id    TEXT,
  deleted_at        TIMESTAMPTZ,
  UNIQUE (user_id, module_id)
);

CREATE INDEX IF NOT EXISTS idx_sync_modules_user
  ON sync_modules (user_id, server_updated_at);

-- 2. Journal monotone : sert de curseur de pull, sans dépendre des horloges.
CREATE TABLE IF NOT EXISTS sync_changes (
  seq        BIGSERIAL PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module_id  TEXT NOT NULL,
  revision   BIGINT NOT NULL,
  operation  TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sync_changes_user_seq
  ON sync_changes (user_id, seq);

-- 3. Idempotence des envois : un `op_id` ne s'applique qu'une fois par compte.
CREATE TABLE IF NOT EXISTS sync_operations (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  op_id      UUID NOT NULL,
  module_id  TEXT NOT NULL,
  revision   BIGINT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, op_id)
);

-- 4. Archive des versions perdantes lors d'un conflit (récupérables).
CREATE TABLE IF NOT EXISTS sync_conflicts (
  id               BIGSERIAL PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module_id        TEXT NOT NULL,
  field            TEXT NOT NULL,
  losing_payload   JSONB NOT NULL,
  winning_revision BIGINT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sync_conflicts_user
  ON sync_conflicts (user_id, created_at DESC);
