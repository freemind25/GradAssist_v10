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

/** Remplace le nom dans les groupes de travail (membres et notes individuelles), sans doublon. */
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
    const hasMember = group.studentNames.some((name) => cleanName(name) === from);
    const pointsEntries = group.memberPoints ? Object.keys(group.memberPoints) : [];
    const hasPoints = pointsEntries.some((name) => cleanName(name) === from);
    if (!hasMember && !hasPoints) return group;

    let names = group.studentNames;
    if (hasMember) {
      const deduped: string[] = [];
      for (const name of group.studentNames) {
        const value = cleanName(name) === from ? to : name;
        if (!deduped.includes(value)) deduped.push(value);
      }
      names = deduped;
    }

    let memberPoints = group.memberPoints;
    if (hasPoints && group.memberPoints) {
      const updated: Record<string, number> = {};
      let moved: number | undefined;
      for (const [name, points] of Object.entries(group.memberPoints)) {
        if (cleanName(name) === from) {
          moved = points;
        } else {
          updated[name] = points;
        }
      }
      // Le nom renommé fait foi en cas de collision, comme pour les présences.
      if (moved !== undefined) updated[to] = moved;
      memberPoints = updated;
    }

    changed = true;
    return { ...group, studentNames: names, memberPoints };
  });

  return changed ? next : groups;
}
