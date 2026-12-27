// Practical groups for the Research Studio. Group definitions come from the
// lecturer's sheet (six practical groups, 50-student cap). Students add
// themselves — memberships live in the database, not here.

export type StudyGroup = {
  id: string;
  name: string;
  schedule: string;
  capacity: number;
  sessionCount: number;
  testCount: number;
  examCount: number;
};

export const GROUP_CAPACITY = 50;

/** Sentinel group id for the whole-class assessment view (all groups at once). */
export const CLASS_ASSESS_GROUP = "__all__";
export const DEFAULT_SESSION_COUNT = 4;
export const DEFAULT_TEST_COUNT = 3;
export const DEFAULT_EXAM_COUNT = 1;

export const VALID_PROGRAMMES = [
  "BASS",
  "B.Sc",
  "BSc IS",
  "BSc IT",
  "B.Sc.Comp.Sci.Ed",
  "BSc.GISc",
  "Bsc. Act. Fin Math",
  "B.Eng(Electrical And Electronics)",
  "BEd Secondary Science",
] as const;

/** UNESWA groups keep their exact programmes and student numbers. Other
 *  institutions have their own, so anything sensible is accepted there. */
export const hasFixedStudentRules = (institution: string) => institution.trim().toUpperCase() === "UNESWA";

/** What is wrong with a student's details, or null when they are fine. */
export function checkStudentDetails(
  details: { name: string; surname: string; programme: string; studentId: string },
  fixedRules: boolean
): string | null {
  if (!details.name.trim() || !details.surname.trim()) return "Name and surname are required.";
  if (fixedRules) {
    if (!isValidProgramme(details.programme)) return "Choose a valid programme.";
    if (!isValidStudentId(details.studentId)) return "Student ID must be 6 or 9 digits.";
    return null;
  }
  if (details.programme.trim().length > 80) return "Shorten the programme name.";
  if (!/^[A-Za-z0-9][A-Za-z0-9/._-]{1,31}$/.test(details.studentId.trim())) return "Enter your student number, without spaces.";
  return null;
}

/** "Group A", "Group B" … for a new set, skipping names already in use. */
export function nextGroupNames(count: number, taken: string[]): string[] {
  const used = new Set(taken.map((t) => t.trim().toLowerCase()));
  const names: string[] = [];
  for (let i = 0; names.length < count && i < 200; i += 1) {
    const name = `Group ${i < 26 ? String.fromCharCode(65 + i) : i + 1}`;
    if (!used.has(name.toLowerCase())) names.push(name);
  }
  return names;
}

export function isValidProgramme(value: string): boolean {
  return VALID_PROGRAMMES.some((p) => p.toLowerCase() === value.trim().toLowerCase());
}

export function isValidStudentId(value: string): boolean {
  return /^\d{6}$|^\d{9}$/.test(value.trim());
}

export const STUDY_GROUPS: StudyGroup[] = [
  { id: "group-a", name: "Group A", schedule: "Friday, 1 – 3 PM", capacity: GROUP_CAPACITY, sessionCount: DEFAULT_SESSION_COUNT, testCount: DEFAULT_TEST_COUNT, examCount: DEFAULT_EXAM_COUNT },
  { id: "group-b", name: "Group B", schedule: "Wednesday, 10:00 – 11:50 AM", capacity: GROUP_CAPACITY, sessionCount: DEFAULT_SESSION_COUNT, testCount: DEFAULT_TEST_COUNT, examCount: DEFAULT_EXAM_COUNT },
  { id: "group-c", name: "Group C", schedule: "Monday, 1 – 3 PM", capacity: GROUP_CAPACITY, sessionCount: DEFAULT_SESSION_COUNT, testCount: DEFAULT_TEST_COUNT, examCount: DEFAULT_EXAM_COUNT },
  { id: "group-d", name: "Group D", schedule: "Tuesday, 4 – 6 PM", capacity: GROUP_CAPACITY, sessionCount: DEFAULT_SESSION_COUNT, testCount: DEFAULT_TEST_COUNT, examCount: DEFAULT_EXAM_COUNT },
  { id: "group-e", name: "Group E", schedule: "Thursday, 4 – 6 PM", capacity: GROUP_CAPACITY, sessionCount: DEFAULT_SESSION_COUNT, testCount: DEFAULT_TEST_COUNT, examCount: DEFAULT_EXAM_COUNT },
  { id: "group-f", name: "Group F", schedule: "Wednesday, 2 – 4 PM", capacity: GROUP_CAPACITY, sessionCount: DEFAULT_SESSION_COUNT, testCount: DEFAULT_TEST_COUNT, examCount: DEFAULT_EXAM_COUNT },
];

export function getGroupById(id: string): StudyGroup | undefined {
  return STUDY_GROUPS.find((g) => g.id === id);
}
