## What was done

Made the backup reminder (`BackupReminder`) compact — a single-line strip instead of a full banner.

### Changes
- **`src/components/backup-reminder.tsx`**: Compact strip with warning icon, message, and "Télécharger une sauvegarde" button on one line. Keeps dismiss (X) and safety snapshot details.
- **`src/components/sync-status.tsx`**: Shorter consent banner description; privacy link in a collapsible `<details>`.
- **`src/app/page.tsx`**: Added `sessionStorage` persistence so dismissing the reminder hides it for the session.

### Verification
- `npx tsc --noEmit` → OK
- `npx next lint` → OK (only pre-existing warnings)

### Result
The reminder is now a discreet strip at the top of the page. It stays hidden after dismissal and does not repeatedly interrupt the user.
