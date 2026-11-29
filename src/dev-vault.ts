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
}

export const SAMPLE_FOLDER_PATH = 'C:\\Users\\you\\Documents\\Biology vault';

export const SAMPLE_FOLDER: DevFolder = {
  name: 'Biology vault',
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
