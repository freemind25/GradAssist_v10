/**
 * Environnement des tests : secrets factices uniquement, jamais de vraie clé.
 */

process.env.JWT_SECRET ??= 'test-secret-gradeassist-sync';
