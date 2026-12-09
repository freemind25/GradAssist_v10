-- =========================================================================
-- 000_users.sql — Table des comptes (prérequis du schéma de synchronisation)
--
-- Appliqué par `npm run db:migrate`. Idempotent : si la table existe déjà
-- (créée par l'application au démarrage), l'instruction ne fait rien.
--
-- Nécessaire pour que 001_sync.sql puisse déclarer la contrainte
-- `REFERENCES users(id) ON DELETE CASCADE` sur une base fraîche, y compris
-- une branche Neon créée pour les tests.
-- =========================================================================

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  department TEXT,
  role TEXT NOT NULL DEFAULT 'teacher' CHECK (role IN ('teacher', 'admin', 'guest')),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
