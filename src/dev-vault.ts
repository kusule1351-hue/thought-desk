/**
 * A small folder of notes as another app keeps them, for the browser
 * stand-in (dev-mock.ts): what "choose a folder" finds there when a test
 * hasn't set one. It has what real vaults have: folders, links by name,
 * properties, tags, a picture, a file, a callout, and a board no page can show.
 */

const picture = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#f5f5f7"/><ellipse cx="320" cy="180" rx="210" ry="120" fill="none" stroke="#1d1d1f" stroke-width="3"/><circle cx="270" cy="170" r="46" fill="none" stroke="#1d1d1f" stroke-width="3"/><circle cx="270" cy="170" r="14" fill="#1d1d1f"/><ellipse cx="410" cy="210" rx="34" ry="16" fill="none" stroke="#8e8e93" stroke-width="3"/><ellipse cx="400" cy="130" rx="30" ry="14" fill="none" stroke="#8e8e93" stroke-width="3"/><text x="320" y="340" font-family="sans-serif" font-size="18" text-anchor="middle" fill="#1d1d1f">A cell</text></svg>`;

const data = (mime: string, text: string) => `data:${mime};base64,${btoa(text)}`;

export interface DevFolder {
  name: string;
  /** Path → a note's text, or a `data:` address for a picture or file. */
  files: Record<string, string>;
  /** It is an Obsidian vault (the real folder would have `.obsidian` in it). */
  obsidian?: boolean;
}

export const SAMPLE_FOLDER_PATH = 'C:\\Users\\you\\Documents\\Biology vault';

export const SAMPLE_FOLDER: DevFolder = {
  name: 'Biology vault',
  obsidian: true,
  files: {
    'Home.md': `---
tags: [biology, semester-1]
---
Everything for BIO 101 this semester.

- [[Cell structure]]
- [[Photosynthesis|How plants make sugar]]
- [[Exam prep]]

The reading list is in ![[Reading list.txt]]
`,
    'Lectures/Cell structure.md': `---
tags:
  - biology
  - lecture
aliases: [Cells]
lecturer: Dr. Okafor
---
# Cell structure

A cell is the smallest unit that is ==alive on its own==. See also [[Photosynthesis]].

![[cell.svg]]

> [!warning] On the exam
> Know the difference between a **prokaryote** and a **eukaryote**.

| Part | What it does |
| --- | --- |
| Nucleus | Keeps the DNA |
| Mitochondrion | Makes ATP |

- [x] Read chapter 3
- [ ] Draw a cell from memory #revise
`,
    'Lectures/Photosynthesis.md': `# Photosynthesis

Plants turn light into sugar in the chloroplasts of their [[Cells]].

$$
6CO_2 + 6H_2O \\rightarrow C_6H_{12}O_6 + 6O_2
$$

The light reactions need $H_2O$; the Calvin cycle needs $CO_2$.

More in [the first lecture](Cell%20structure.md).
`,
    'Exam prep/Exam prep.md': `---
icon: "🎯"
favorite: true
---
Cards for the midterm.

What keeps the DNA? :: The nucleus
What makes ATP? :: The mitochondrion
`,
    'Exam prep/Week 7 checklist.md': `1. Reread [[Cell structure]]
2. Do the cards in [[Exam prep]]
3. Ask about [[Meiosis]] in office hours
`,
    'attachments/cell.svg': data('image/svg+xml', picture),
    'attachments/Reading list.txt': data('text/plain', 'Campbell Biology, chapters 3 to 8\nLecture slides, weeks 1 to 6\n'),
    'attachments/unused.png': data('image/png', 'not shown by any note'),
    'Boards/Membrane.canvas': '{"nodes":[],"edges":[]}',
  },
};

/** A zip as the stand-in knows one: path → a note's text, a `data:` address, or a zip inside it (its own entries). */
export interface DevZipEntries {
  [path: string]: string | DevZipEntries;
}

export interface DevZip {
  /** The zip's name without `.zip`. */
  name: string;
  entries: DevZipEntries;
}

export const SAMPLE_ZIP_PATH = 'C:\Users\you\Downloads\Export-5f3c9b2a-7d41-4e8a-9c0b-2d6e8f1a3b5c.zip';

const COURSE = 'Biology 101 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d';
const LECTURE = 'Lecture Notes 2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e';
const PHOTO = 'Photosynthesis 3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f';
const READING = 'Reading List 4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a';
const url = (path: string) => path.split('/').map(encodeURIComponent).join('/');

/**
 * A Notion export ("Markdown & CSV") as its zip holds it: ids after every
 * name, links and pictures written with them, a callout, a database (its CSV
 * twice, and a page for each row) and two pages of one name.
 */
export const SAMPLE_NOTION: DevZip = {
  name: 'Export-5f3c9b2a-7d41-4e8a-9c0b-2d6e8f1a3b5c',
  entries: {
    [`${COURSE}.md`]: `# Biology 101

Everything for the course, moved from Notion.

[Lecture Notes](${url(`${COURSE}/${LECTURE}.md`)})

[Reading List](${url(`${COURSE}/${READING}.csv`)})

<aside>
💡 Exams are in week 8 and week 15.
</aside>
`,
    [`${COURSE}/${LECTURE}.md`]: `# Lecture Notes

Cells are the smallest unit of life.

![cell.svg](${url(`${LECTURE}/cell.svg`)})

See also [Photosynthesis](${url(`${PHOTO}.md`)}).
`,
    [`${COURSE}/${LECTURE}/cell.svg`]: data('image/svg+xml', picture),
    [`${COURSE}/${PHOTO}.md`]: `# Photosynthesis

Light becomes sugar. Back to [Lecture Notes](${url(`${LECTURE}.md`)}).
`,
    [`${COURSE}/${READING}.csv`]: 'Name,Author,Status\nCampbell Biology,Urry,Reading\nThe Cell,Alberts,To read\n',
    [`${COURSE}/${READING}_all.csv`]: 'Name,Author,Status,Pages\nCampbell Biology,Urry,Reading,1488\nThe Cell,Alberts,To read,1464\n',
    [`${COURSE}/${READING}/Campbell Biology 5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b.md`]: `# Campbell Biology

Author: Urry
Status: Reading
Pages: 1488

Chapters 3 to 8 first.
`,
    [`${COURSE}/${READING}/The Cell 6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c.md`]: `# The Cell

Author: Alberts
Status: To read
`,
    'Notes 7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d.md': '# Notes\n\nThe first page called Notes.\n',
    'Notes 8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e.md': '# Notes\n\nThe second page called Notes.\n',
  },
};
