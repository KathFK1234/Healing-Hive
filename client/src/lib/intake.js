// The parts of an intake note, in the order the web app shows them.
// server/src/modules/intake/intake.service.js (FIELDS) has the same keys,
// labels and limits: server/test/intake.test.js checks the two agree.
export const INTAKE_FIELDS = [
  { key: 'whatBringsYou', label: 'What brings me', max: 1000, rows: 3 },
  { key: 'hopes', label: 'What I hope for', max: 1000, rows: 3 },
  { key: 'avoid', label: 'Things to avoid', max: 1000, rows: 3 },
  { key: 'language', label: 'Preferred language', max: 60 },
  { key: 'pronouns', label: 'Pronouns', max: 40 },
  { key: 'freeText', label: 'Anything else', max: 2000, rows: 4 },
];
