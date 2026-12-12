// The sample workspaces the README pictures are taken from (readme.spec.ts): Ana's semester,
// and the one of Ben, the friend she writes the study plan with. They're seeded into the
// browser preview's stand-in backend (src/dev-mock.ts) through its localStorage keys,
// the way site/scripts/workspace.mjs seeds the website's pictures. Dates count from the
// day the pictures are taken, so "Today" and "Tomorrow" on the cards are always right.

import { randomUUID } from 'node:crypto';

type Json = Record<string, unknown>;

/** A day counted from today, as the app writes dates (YYYY-MM-DD, local time). */
export function iso(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// --------------------------------------------------------------- editor JSON

const t = (text: string, ...marks: string[]) => (marks.length ? { type: 'text', text, marks: marks.map((type) => ({ type })) } : { type: 'text', text });
const p = (...content: Json[]) => ({ type: 'paragraph', content });
const h = (level: number, text: string) => ({ type: 'heading', attrs: { level }, content: [t(text)] });
const tasks = (...items: [boolean, ...Json[]][]) => ({
  type: 'taskList',
  content: items.map(([checked, ...content]) => ({ type: 'taskItem', attrs: { checked }, content: [p(...content)] })),
});
const bullets = (...items: string[]) => ({ type: 'bulletList', content: items.map((text) => ({ type: 'listItem', content: [p(t(text))] })) });
const math = (latex: string) => ({ type: 'inlineMath', attrs: { latex } });
const mention = (id: string, kind = 'page') => ({ type: 'mention', attrs: { id, kind } });
const card = (id: string, front: string, back: string) => ({
  type: 'flashcard',
  attrs: { id },
  content: [
    { type: 'flashcardFront', content: [t(front)] },
    { type: 'flashcardBack', content: [t(back)] },
  ],
});
const doc = (...content: Json[]) => JSON.stringify({ type: 'doc', content });

/** The study plan the two friends write together. No links to other pages in it: on Ben's side they'd point nowhere. */
export const STUDY_PLAN = doc(
  p(t('Before the final:')),
  tasks([true, t('Review chapters 1–3')], [false, t('Redo practice exam')], [false, t('Make flashcards for cell parts')], [false, t('Practice the osmosis lab')]),
  p(t('Rate: '), math('\\frac{dC}{dt} = -kC')),
);

// ------------------------------------------------------------------ records

function builders(now: number) {
  const page = (title: string, icon: string, parentId: string | null, position: number, content = '', extra: Json = {}) => ({
    id: randomUUID(),
    parentId,
    title,
    icon,
    position,
    favorite: 0,
    fullWidth: false,
    createdAt: now - 30 * 864e5,
    updatedAt: now - (position + 1) * 3_600_000,
    deletedAt: null,
    tags: [] as string[],
    kind: '',
    sharedRoom: null,
    content,
    text: '',
    ...extra,
  });
  const course = (name: string, color: string, position: number, pageId: string | null, extra: Json = {}) => ({
    id: randomUUID(),
    name,
    color,
    position,
    createdAt: now - 90 * 864e5,
    teacher: '',
    email: '',
    officeHours: '',
    room: '',
    pageId,
    weights: {},
    ...extra,
  });
  const assignment = (title: string, courseId: string | null, dueDate: string | null, extra: Json = {}) => ({
    id: randomUUID(),
    title,
    courseId,
    dueDate,
    dueTime: null,
    status: 'todo',
    priority: 0,
    notes: '',
    pageId: null,
    fileIds: [],
    createdAt: now - 14 * 864e5,
    updatedAt: now - 864e5,
    completedAt: null,
    deletedAt: null,
    tags: [] as string[],
    sourceUid: null,
    score: null,
    maxScore: null,
    category: '',
    ...extra,
  });
  const event = (title: string, startDate: string, startTime: string | null, endTime: string | null, extra: Json = {}) => ({
    id: randomUUID(),
    title,
    startDate,
    startTime,
    endDate: startDate,
    endTime,
    color: '',
    courseId: null,
    location: '',
    notes: '',
    repeat: 'none',
    repeatUntil: null,
    pageId: null,
    createdAt: now - 30 * 864e5,
    updatedAt: now - 30 * 864e5,
    deletedAt: null,
    tags: [] as string[],
    exdates: [] as string[],
    sourceUid: null,
    ...extra,
  });
  return { page, course, assignment, event };
}

/**
 * Saved preferences: past every first-run note, so nothing pops up over the picture.
 *
 * The dark pictures use the app's default dark theme (#1c1c1e, since 2 December 2026); the
 * pure black of the October pictures is no longer a theme. For a near-black look, add
 * `palette: 'custom', customTheme: { hue: 0, tint: 0 }` (the colour wheel with no tint:
 * about #0f0f0f), though that isn't what people see when they install it.
 */
function prefs(theme: 'light' | 'dark', name: string): Json {
  return {
    theme,
    name,
    welcomed: true,
    importIntroduced: true,
    // The card about free sync storage shows once per install: this one has seen it.
    syncWelcomed: { guest: true },
    setupHidden: true,
    sidebarList: 'favorites',
    // Wide enough for the whole name beside the Mac's window buttons ("Thought Desk", not "Thought …").
    sidebarWidth: 288,
    // Tags off the sidebar, so its list ends well inside the hero's window.
    sidebarHidden: { tags: true },
    calendarMode: 'month',
  };
}

export interface Seed {
  pages: Json[];
  planner: Json;
  plan: Json | null;
  prefs: Json;
}

// -------------------------------------------------------------------- Ana

export function anaWorkspace(): Seed {
  const now = Date.now();
  const { page, course, assignment, event } = builders(now);

  const biology = page('Biology', 'icon:dna:green', null, 0);
  const history = page('History', 'icon:landmark:orange', null, 1);
  const cs = page('Computer Science', 'icon:code:blue', null, 2);
  const bio = course('Biology', 'green', 0, biology.id, { teacher: 'Dr. Rivera', room: 'Science 204', officeHours: 'Tue 2–4 PM', weights: { Exams: 60, Labs: 40 } });
  const hist = course('History', 'orange', 1, history.id, { teacher: 'Prof. Okafor', room: 'Hall 3' });
  const comp = course('Computer Science', 'blue', 2, cs.id, { teacher: 'Dr. Lindqvist', room: 'Lab 2' });

  const lab = assignment('Lab report: osmosis', bio.id, iso(1), { dueTime: '23:59', priority: 3, status: 'doing', tags: ['lab'], category: 'Labs' });
  const reading = assignment('Read chapter 9', hist.id, iso(0), { priority: 1 });
  const problems = assignment('Problem set 6', comp.id, iso(2), { dueTime: '17:00', priority: 2 });
  const slides = assignment('Group project slides', comp.id, iso(3), { priority: 1, status: 'doing' });
  const quiz = assignment('Quiz 3: genetics', bio.id, iso(-4), { status: 'done', completedAt: now - 4 * 864e5, score: 18, maxScore: 20, category: 'Exams' });

  // Studied in this order: the study picture answers Diffusion first, then shows Osmosis ("1 of 8").
  const deck = page(
    'Cell vocabulary',
    'icon:layers:green',
    biology.id,
    1,
    doc(
      p(t('Key terms for the final.')),
      card('k1', 'Diffusion', 'Particles spreading from high to low concentration'),
      card('k2', 'Osmosis', 'Water moving across a membrane toward the side with more solute'),
      card('k3', 'Mitochondria', 'Makes the cell’s energy (ATP)'),
      card('k4', 'Ribosome', 'Builds proteins'),
      card('k5', 'Nucleus', 'Holds the cell’s DNA'),
      card('k6', 'Cell membrane', 'Controls what enters and leaves the cell'),
      card('k7', 'Chloroplast', 'Turns light into chemical energy'),
      card('k8', 'Vacuole', 'Stores water and keeps a plant cell firm'),
    ),
  );
  const lecture = page(
    'Osmosis and water potential',
    'icon:notebook-pen:green',
    biology.id,
    0,
    doc(
      p(t('Osmosis', 'bold'), t(' is water moving across a membrane toward the side with more dissolved solute.')),
      h(2, 'Water potential'),
      p(t('Water flows from higher to lower water potential, '), math('\\Psi'), t(', measured in megapascals.')),
      { type: 'mathBlock', attrs: { latex: '\\Psi = \\Psi_s + \\Psi_p' } },
      h(2, 'To do'),
      tasks([true, t('Read chapter 7, pages 88–104')], [false, t('Finish '), mention(lab.id, 'assignment')], [false, t('Review '), mention(deck.id)]),
    ),
    { favorite: now - 60_000 },
  );
  const studyPlan = page('Study plan', 'icon:book-open:purple', null, 3, STUDY_PLAN, { tags: ['exam'], favorite: now, updatedAt: now - 10 * 60_000 });

  const pages = [
    biology,
    lecture,
    deck,
    page('Microscope lab', 'icon:microscope:green', biology.id, 2, doc(p(t('Onion skin at 400×: the cell walls are easy to see, the nuclei need the stain.')))),
    history,
    page(
      'Essay outline: the printing press',
      'icon:scroll-text:orange',
      history.id,
      0,
      doc(h(2, 'Thesis'), p(t('Cheap printing spread ideas faster than anyone could control them.')), h(2, 'Points'), bullets('Luther’s pamphlets', 'Scientific journals', 'Newspapers and rumour')),
    ),
    cs,
    page('Problem set notes', 'icon:binary:blue', cs.id, 0, doc(p(t('Merge sort: split, sort each half, merge. '), math('O(n \\log n)'), t(' every time.')))),
    studyPlan,
    page('Ideas', 'icon:lightbulb:yellow', null, 4, doc(bullets('A study timer that pauses with your calendar', 'Ask about the summer research program'))),
    page('Journal', 'icon:feather:pink', null, 5, doc(p(t('Long day, good lab. The osmosis results finally made sense.')))),
  ];

  const weekly = (title: string, back: number, start: string, end: string, courseId: string, location: string) =>
    event(title, iso(-back), start, end, { courseId, location, repeat: 'weekly' });
  const planner = {
    courses: [bio, hist, comp],
    assignments: [
      lab,
      reading,
      problems,
      slides,
      quiz,
      assignment('Essay: the printing press', hist.id, iso(5), { priority: 2 }),
      assignment('Final exam review sheet', bio.id, iso(6)),
      assignment('Weekly reflection', null, iso(-2), { status: 'done', completedAt: now - 2 * 864e5 }),
    ],
    events: [
      weekly('Biology lecture', 26, '09:00', '10:30', bio.id, 'Hall B'),
      weekly('Biology lecture', 24, '09:00', '10:30', bio.id, 'Hall B'),
      weekly('History seminar', 25, '13:00', '14:00', hist.id, 'Hall 3'),
      weekly('CS lab', 23, '11:00', '13:00', comp.id, 'Lab 2'),
      event('Study group', iso(1), '16:00', '18:00', { color: 'purple', location: 'Library' }),
      event('Biology final', iso(7), '10:00', '12:00', { courseId: bio.id, tags: ['exam'], location: 'Hall B' }),
    ],
    files: [],
    tags: [
      { name: 'exam', color: 'red' },
      { name: 'lab', color: 'green' },
    ],
    sessions: [],
    reviews: [],
    chats: [],
  };

  // The Plan board: tasks of her own beside assignments pulled from Study Hub. A linked card sits in a
  // column of its assignment's status (src/lib/plan.svelte.ts), so each one here matches it.
  const BOARD = 'plan-board-default';
  let n = 0;
  const planCard = (columnId: string, sortKey: string, extra: Json) => {
    n++;
    return {
      id: randomUUID(),
      boardId: BOARD,
      columnId,
      sortKey,
      number: n,
      assignmentId: null,
      title: '',
      notes: '',
      courseId: null,
      pageId: null,
      dueDate: null,
      priority: 0,
      points: null,
      estimateMin: null,
      checklist: [] as Json[],
      createdAt: now - (40 - n) * 3_600_000,
      updatedAt: now - (40 - n) * 3_600_000,
      deleted: false,
      ...extra,
    };
  };
  const check = (text: string, done: boolean) => ({ id: randomUUID(), text, done });
  const plan = {
    boards: [{ id: BOARD, name: 'Finals prep', sortKey: 'a0', createdAt: now - 10 * 864e5, updatedAt: now - 864e5, deleted: false }],
    columns: (
      [
        ['plan-col-todo', 'todo', 'a0'],
        ['plan-col-doing', 'doing', 'a1'],
        ['plan-col-review', 'doing', 'a2'],
        ['plan-col-done', 'done', 'a3'],
      ] as const
    ).map(([id, kind, sortKey]) => ({ id, boardId: BOARD, name: '', kind, sortKey, collapsed: false, createdAt: 0, updatedAt: 0, deleted: false })),
    cards: [
      planCard('plan-col-done', 'a0', { title: 'Review chapters 1–3', courseId: bio.id }),
      planCard('plan-col-done', 'a1', { assignmentId: quiz.id }),
      planCard('plan-col-doing', 'a0', { assignmentId: lab.id }),
      planCard('plan-col-doing', 'a1', {
        title: 'Redo practice exam',
        courseId: bio.id,
        priority: 2,
        points: 3,
        checklist: [check('Part A: cells', true), check('Part B: genetics', true), check('Part C: osmosis', false), check('Check answers', false)],
      }),
      planCard('plan-col-review', 'a0', { assignmentId: slides.id }),
      planCard('plan-col-review', 'a1', { title: 'Proofread essay outline', courseId: hist.id, estimateMin: 30 }),
      planCard('plan-col-todo', 'a0', { assignmentId: reading.id }),
      planCard('plan-col-todo', 'a1', { assignmentId: problems.id }),
      planCard('plan-col-todo', 'a2', {
        title: 'Make flashcards for cell parts',
        courseId: bio.id,
        estimateMin: 45,
        checklist: [check('Organelles', true), check('Membrane transport', false), check('Cell cycle', false)],
      }),
      planCard('plan-col-done', 'a2', { title: 'Book a library room' }),
    ],
  };

  return { pages, planner, plan, prefs: prefs('dark', 'Ana') };
}

// -------------------------------------------------------------------- Ben

export function benWorkspace(): Seed {
  const now = Date.now();
  const { page, course, assignment } = builders(now);
  const biology = page('Biology', 'icon:dna:green', null, 0);
  const bio = course('Biology', 'green', 0, biology.id, { teacher: 'Dr. Rivera', room: 'Science 204' });
  const pages = [
    biology,
    page('Lab notebook', 'icon:notebook-pen:green', biology.id, 0, doc(p(t('Potato cores in salt water: they lost mass above 0.4 M.')))),
    page('Exam review', 'icon:layers:green', biology.id, 1, doc(p(t('Go over the practice exam with Ana.')))),
    page('Reading notes', 'icon:book-open:purple', null, 1, doc(p(t('Chapter 7: membranes and transport.')))),
    page('Ideas', 'icon:lightbulb:yellow', null, 2, doc(bullets('Make a lab checklist for Friday'))),
    page('Journal', 'icon:feather:pink', null, 3, doc(p(t('Finals in a week. One chapter a day.')))),
  ];
  const planner = {
    courses: [bio],
    assignments: [assignment('Lab report: osmosis', bio.id, iso(1), { dueTime: '23:59', priority: 3, status: 'doing' })],
    events: [],
    files: [],
    tags: [],
    sessions: [],
    reviews: [],
    chats: [],
  };
  return { pages, planner, plan: null, prefs: prefs('light', 'Ben') };
}

/** More books for the stand-in's own sample reading list (it seeds four). */
export const BOOKS: [string, string, string, string[], number, string?][] = [
  ['Frankenstein', 'Mary Shelley', 'finished', ['fiction', 'course'], 280, 'r5'],
  ['The Gene', 'Siddhartha Mukherjee', 'reading', ['science'], 592],
  ['Brave New World', 'Aldous Huxley', 'finished', ['fiction', 'course'], 288, 'r4'],
  ['Guns, Germs, and Steel', 'Jared Diamond', 'want', ['history'], 480],
  ['A Short History of Nearly Everything', 'Bill Bryson', 'reading', ['science', 'history'], 544],
];
