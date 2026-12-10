import type { AttendanceData, QuickNote, WorkGroup } from '@/types';

/**
 * Données rattachées au nom d'un étudiant : présences, notes rapides et
 * groupes de travail. Le renommage suit la même règle que la note : les noms
 * sont comparés sans espaces de bord, et le nouveau nom fait foi en cas de
 * collision. Chaque fonction renvoie la valeur d'origine si rien ne change,
 * pour éviter une mise à jour inutile du module.
 */

function cleanName(value: string): string {
  return value.trim();
}

/** Déplace les présences d'un étudiant vers son nouveau nom, pour chaque date. */
export function renameAttendanceStudent(
  attendance: AttendanceData,
  previousName: string,
  nextName: string
): AttendanceData {
  const from = cleanName(previousName);
  const to = cleanName(nextName);
  if (!from || !to || from === to) return attendance;

  let changed = false;
  const next: AttendanceData = {};

  for (const [date, record] of Object.entries(attendance)) {
    const entry = Object.entries(record).find(([name]) => cleanName(name) === from);
    if (!entry) {
      next[date] = record;
      continue;
    }

    const updated = { ...record };
    delete updated[entry[0]];
    updated[to] = entry[1];
    next[date] = updated;
    changed = true;
  }

  return changed ? next : attendance;
}

/** Rattache les notes rapides d'un étudiant à son nouveau nom. */
export function renameQuickNotesStudent(
  notes: QuickNote[],
  previousName: string,
  nextName: string
): QuickNote[] {
  const from = cleanName(previousName);
  const to = cleanName(nextName);
  if (!from || !to || from === to) return notes;

  let changed = false;
  const next = notes.map((note) => {
    if (cleanName(note.studentName) !== from || note.studentName === to) return note;
    changed = true;
    return { ...note, studentName: to };
  });

  return changed ? next : notes;
}

/** Remplace le nom dans les groupes de travail, sans doublon. */
export function renameWorkGroupStudent(
  groups: WorkGroup[],
  previousName: string,
  nextName: string
): WorkGroup[] {
  const from = cleanName(previousName);
  const to = cleanName(nextName);
  if (!from || !to || from === to) return groups;

  let changed = false;
  const next = groups.map((group) => {
    if (!group.studentNames.some((name) => cleanName(name) === from)) return group;

    const names: string[] = [];
    for (const name of group.studentNames) {
      const value = cleanName(name) === from ? to : name;
      if (!names.includes(value)) names.push(value);
    }
    changed = true;
    return { ...group, studentNames: names };
  });

  return changed ? next : groups;
}
