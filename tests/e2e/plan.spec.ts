// Plan (docs/plan.md): a board of columns and cards. Its place in the
// sidebar and Ctrl+7; boards made, switched, renamed and deleted (never the
// last); quick add; cards and columns dragged with the pointer, or moved
// with Alt and the arrows, each move one Undo; folding a column; the
// filters; Done showing only its latest; assignments pulled from Study Hub,
// whose status follows the column they're dragged to; and the card's panel.
import { test, expect, open, MOD } from './fixtures';
import type { Locator, Page } from '@playwright/test';

const sidebar = (page: Page) => page.locator('.sidebar');
const navRows = (page: Page) => sidebar(page).locator('nav.views .nav-row');
const planRow = (page: Page) => navRows(page).filter({ has: page.locator('.label', { hasText: /^Plan$/ }) });
const boardName = (page: Page) => page.locator('.plan .board-name h1');
const board = (page: Page) => page.locator('.plan .board');
const exact = (s: string) => new RegExp(`^${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
const lane = (page: Page, name: string) => board(page).locator('section.lane', { has: page.locator('h2.name', { hasText: exact(name) }) });
const titles = (page: Page, column: string) => lane(page, column).locator('[data-card] .card .title');
const card = (page: Page, title: string) => board(page).locator('[data-card]', { has: page.locator('.title', { hasText: exact(title) }) }).locator('.card');
const columnNames = (page: Page) => board(page).locator('section.lane h2.name, section.lane .rail-name');
const toast = (page: Page, text: string | RegExp) => page.locator('.toast', { hasText: text });
const menuItem = (page: Page, name: string) => page.getByRole('menu').getByRole('menuitem', { name: exact(name) });

/** Opens a menu, once the last one has faded out (or its items would be there twice). */
async function openMenu(page: Page, button: Locator) {
  await expect(page.getByRole('menu')).toHaveCount(0);
  await button.click();
  await expect(page.getByRole('menu')).toHaveCount(1);
}
const boardMenu = (page: Page) => openMenu(page, page.locator('.plan .board-name'));
async function columnMenu(page: Page, column: string) {
  await lane(page, column).locator('.head').hover();
  await openMenu(page, lane(page, column).getByRole('button', { name: `${column} options` }));
}
const inspector = (page: Page) => page.locator('.plan .inspector');

async function openPlan(page: Page) {
  await open(page);
  await planRow(page).locator('.nav-main').click();
  await expect(boardName(page)).toHaveText('My plan');
}

/** Answers the app's own name dialog. */
async function answer(page: Page, text: string) {
  const field = page.locator('.dialog.prompt input.field');
  await expect(field).toBeVisible();
  await field.fill(text);
  await field.press('Enter');
  await expect(field).toHaveCount(0);
}

/** Types cards into a column with its quick add, one Enter each. */
async function quickAdd(page: Page, column: string, list: string[]) {
  const field = lane(page, column).locator('.composer textarea');
  if (!(await field.count())) await lane(page, column).locator('.foot .add').click();
  await expect(field).toBeFocused();
  for (const title of list) {
    await field.fill(title);
    await field.press('Enter');
    await expect(card(page, title)).toHaveCount(1);
    await expect(field, 'the field stays, for the next one').toBeFocused();
  }
  await field.press('Escape');
  await expect(field).toHaveCount(0);
}

/** The first-run page's "New card": shows the columns, typing in the first. */
const firstCard = (page: Page) => page.locator('.plan .first').getByRole('button', { name: 'New card', exact: true });

/** An empty board, its columns showing (past the first-run page). */
async function startBoard(page: Page, column: string, list: string[]) {
  await firstCard(page).click();
  await quickAdd(page, column, list);
}

const middle = async (l: Locator) => {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, b };
};

/**
 * Drags with the mouse, as a person does: a press, a few pixels to lift it,
 * then over to `to` (measured again once the gap has moved), and let go.
 */
async function drag(page: Page, from: Locator, to: () => Promise<{ x: number; y: number }>, check?: () => Promise<void>) {
  const a = await middle(from);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + 6, a.y + 4, { steps: 2 });
  await expect(page.locator('.plan-ghost')).toHaveCount(1);
  let p = await to();
  await page.mouse.move(p.x, p.y, { steps: 10 });
  await page.waitForTimeout(250);
  p = await to();
  await page.mouse.move(p.x, p.y, { steps: 2 });
  await page.waitForTimeout(120);
  if (check) await check();
  await page.mouse.up();
  await expect(page.locator('.plan-ghost')).toHaveCount(0);
}

/** Just inside the top of a column's list: before its first card. */
const topOf = (page: Page, column: string) => async () => {
  const b = (await lane(page, column).locator('[data-cards]').boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + 4 };
};
/** Below a column's cards: at its end. */
const endOf = (page: Page, column: string) => async () => {
  const b = (await lane(page, column).locator('.foot').boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** An assignment's status, from the app's own state. */
const statusOf = (page: Page, title: string) =>
  page.evaluate(async (title) => {
    const { planner } = await import('/src/lib/planner.svelte.ts' as string);
    return planner.assignments.find((a: { title: string }) => a.title === title)?.status as string;
  }, title);

test('Plan sits under Study Hub, opens with Ctrl+7, and can be hidden like the others', async ({ page }) => {
  await open(page);

  await test.step('its row is straight after Study Hub, with the board icon', async () => {
    await expect(navRows(page).locator('.label')).toHaveText(['Home', 'Study Hub', 'Plan', 'Calendar', 'Files', 'Cowork']);
    await expect(planRow(page).locator('[data-icon="board"]')).toHaveCount(1);
  });

  await test.step('Ctrl+7 opens it, named in its tab', async () => {
    await page.keyboard.press(`${MOD}+7`);
    await expect(boardName(page)).toHaveText('My plan');
    await expect(planRow(page)).toHaveClass(/active/);
    await expect(page.locator('.main-pane [role=tab] .tab-title')).toHaveText(['Plan']);
    await expect(page.getByText('Plan your work')).toBeVisible();
  });

  await test.step('Settings → Sidebar hides it; its shortcut still opens it', async () => {
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByRole('tab', { name: 'Sidebar' }).click();
    await page.getByRole('switch', { name: 'Show Plan in the sidebar' }).click();
    await page.keyboard.press('Escape');
    await expect(planRow(page)).toHaveCount(0);
    await sidebar(page).getByRole('button', { name: 'Home' }).click();
    await page.keyboard.press(`${MOD}+7`);
    await expect(boardName(page)).toHaveText('My plan');
  });

  await test.step('and shows it again', async () => {
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByRole('tab', { name: 'Sidebar' }).click();
    await page.getByRole('switch', { name: 'Show Plan in the sidebar' }).click();
    await page.keyboard.press('Escape');
    await expect(navRows(page).locator('.label')).toHaveText(['Home', 'Study Hub', 'Plan', 'Calendar', 'Files', 'Cowork']);
  });

  await test.step('right-click hides it too, with Undo', async () => {
    await planRow(page).locator('.nav-main').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Hide from Sidebar' }).click();
    await expect(planRow(page)).toHaveCount(0);
    await toast(page, 'Plan is hidden').getByRole('button', { name: 'Undo' }).click();
    await expect(planRow(page)).toHaveCount(1);
  });
});

test('a first board: the sample board undoes in one step, quick add keeps going, keys count up and last', async ({ page }) => {
  await openPlan(page);

  await test.step('the first-run page offers a first task or a sample board', async () => {
    await expect(page.getByText('Plan your work')).toBeVisible();
    await page.getByRole('button', { name: 'Load sample study board' }).click();
    await expect(columnNames(page)).toHaveText(['To Do', 'In Progress', 'Review', 'Done']);
    await expect(titles(page, 'To Do')).toHaveText(['History essay', 'Read chapter 4', 'Review flashcards']);
    await expect(titles(page, 'Done')).toHaveText(['Practice quiz']);
    await expect(card(page, 'History essay').locator('.points')).toHaveText('3 pt');
    await expect(card(page, 'History essay')).toContainText('1/3');
    await expect(card(page, 'History essay').locator('svg[aria-label="High priority"]')).toHaveCount(1);
    await toast(page, 'Added a sample board').getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('Plan your work')).toBeVisible();
    await expect(board(page).locator('[data-card]')).toHaveCount(0);
  });

  await test.step('quick add: Enter adds and stays, Esc closes, a character being composed is not a card', async () => {
    await firstCard(page).click();
    const field = lane(page, 'To Do').locator('.composer textarea');
    await expect(field).toBeFocused();
    await field.fill('Buy a notebook');
    await field.press('Enter');
    await field.fill('Email the teacher');
    // An input method still putting a character together: Enter is its own, not ours.
    await field.evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })));
    await expect(titles(page, 'To Do')).toHaveText(['Buy a notebook']);
    await field.press('Enter');
    await expect(titles(page, 'To Do')).toHaveText(['Buy a notebook', 'Email the teacher']);
    await field.press('Escape');
    await expect(field).toHaveCount(0);
  });

  await test.step('each card has the board’s key, numbered on (the sample’s numbers are not reused)', async () => {
    const keys = await board(page).locator('[data-card] .key').allTextContents();
    expect(keys).toHaveLength(2);
    for (const k of keys) expect(k).toMatch(/^MP-\d+$/);
    const [a, b] = keys.map((k) => Number(k.split('-')[1]));
    expect(b).toBe(a + 1);
    expect(a).toBeGreaterThan(6);
  });

  await test.step('N opens quick add, / goes to the filter', async () => {
    await page.locator('body').click({ position: { x: 700, y: 760 } });
    await page.keyboard.press('n');
    await expect(lane(page, 'To Do').locator('.composer textarea')).toBeFocused();
    await page.keyboard.press('Escape');
    await page.keyboard.press('/');
    await expect(page.locator('.plan .filters input')).toBeFocused();
    await page.keyboard.press('Escape');
  });

  await test.step('it is all still there after a restart', async () => {
    await page.reload();
    await sidebar(page).waitFor();
    await expect(boardName(page)).toHaveText('My plan');
    await expect(titles(page, 'To Do')).toHaveText(['Buy a notebook', 'Email the teacher']);
  });
});

test('boards: made, switched, renamed and deleted with Undo; the last one stays', async ({ page }) => {
  await openPlan(page);

  await test.step('the only board can’t be deleted', async () => {
    await boardMenu(page);
    await expect(page.getByRole('menu')).toContainText('Boards');
    await expect(menuItem(page, 'My plan')).toBeVisible();
    await expect(menuItem(page, 'Delete board')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
  });

  await test.step('a new board has the four columns, and keys from its name', async () => {
    await boardMenu(page);
    await menuItem(page, 'New board').click();
    await answer(page, 'Biology lab');
    await expect(boardName(page)).toHaveText('Biology lab');
    await startBoard(page, 'To Do', ['Order slides']);
    await expect(columnNames(page)).toHaveText(['To Do', 'In Progress', 'Review', 'Done']);
    await expect(card(page, 'Order slides').locator('.key')).toHaveText('BL-1');
  });

  await test.step('switching shows each board’s own cards', async () => {
    await boardMenu(page);
    await menuItem(page, 'My plan').click();
    await expect(boardName(page)).toHaveText('My plan');
    await expect(card(page, 'Order slides')).toHaveCount(0);
    await boardMenu(page);
    await menuItem(page, 'Biology lab').click();
    await expect(card(page, 'Order slides')).toHaveCount(1);
  });

  await test.step('renaming', async () => {
    await boardMenu(page);
    await menuItem(page, 'Rename board…').click();
    await answer(page, 'Lab week');
    await expect(boardName(page)).toHaveText('Lab week');
    await expect(card(page, 'Order slides').locator('.key')).toHaveText('LW-1');
  });

  await test.step('deleting, and Undo', async () => {
    await boardMenu(page);
    await menuItem(page, 'Delete board').click();
    await expect(boardName(page)).toHaveText('My plan');
    await toast(page, 'Deleted “Lab week”').getByRole('button', { name: 'Undo' }).click();
    await boardMenu(page);
    await menuItem(page, 'Lab week').click();
    await expect(card(page, 'Order slides')).toHaveCount(1);
  });

  await test.step('deleted for good, the last board is kept again', async () => {
    await boardMenu(page);
    await menuItem(page, 'Delete board').click();
    await expect(boardName(page)).toHaveText('My plan');
    await boardMenu(page);
    await expect(menuItem(page, 'Lab week')).toHaveCount(0);
    await expect(menuItem(page, 'Delete board')).toBeDisabled();
    await page.keyboard.press('Escape');
  });
});

test('cards drag with the pointer within and across columns, lifted with a gap; each move one Undo', async ({ page }) => {
  await openPlan(page);
  await startBoard(page, 'To Do', ['One', 'Two', 'Three']);

  await test.step('a press that barely moves is a click: it opens the card', async () => {
    const a = await middle(card(page, 'Two'));
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(a.x + 2, a.y + 1);
    await page.mouse.up();
    await expect(page.locator('.plan-ghost')).toHaveCount(0);
    await expect(inspector(page).locator('textarea.title')).toHaveValue('Two');
    await inspector(page).getByRole('button', { name: 'Close' }).click();
    await expect(inspector(page)).toHaveCount(0);
  });

  await test.step('within a column: lifted and tilted, a gap as tall as the card opens where it would land', async () => {
    const height = (await card(page, 'Three').boundingBox())!.height;
    await drag(page, card(page, 'Three'), topOf(page, 'To Do'), async () => {
      const ghost = page.locator('.plan-ghost');
      await expect(ghost).toHaveClass(/lifted/);
      // The holder follows the pointer with transform alone; the copy in it is what tilts.
      expect(await ghost.evaluate((el) => getComputedStyle(el).transitionProperty)).toBe('none');
      expect(await ghost.evaluate((el) => getComputedStyle(el).transform)).toMatch(/^matrix/);
      const copy = ghost.locator('.plan-ghost-body');
      await expect.poll(() => copy.evaluate((el) => getComputedStyle(el).rotate)).toBe('1.2deg');
      expect(await copy.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none');
      // The card itself stays, hidden, as the gap: it isn't taken out of the page.
      await expect(lane(page, 'To Do').locator('[data-gap] .card .title')).toHaveText('Three');
      const slot = lane(page, 'To Do').locator('[data-slot]');
      await expect(slot).toHaveCount(1);
      await expect.poll(async () => Math.round((await slot.boundingBox())!.height)).toBe(Math.round(height));
      // The gap is first, where it will land.
      const first = await lane(page, 'To Do').locator('.entry').first().getAttribute('data-slot');
      expect(first).toBe('');
    });
    await expect(titles(page, 'To Do')).toHaveText(['Three', 'One', 'Two']);
    await expect(inspector(page), 'a drag does not open the card').toHaveCount(0);
  });

  await test.step('across columns, to the end of In Progress', async () => {
    await drag(page, card(page, 'One'), endOf(page, 'In Progress'));
    await expect(titles(page, 'To Do')).toHaveText(['Three', 'Two']);
    await expect(titles(page, 'In Progress')).toHaveText(['One']);
    await expect(lane(page, 'In Progress').locator('.count')).toHaveText('1');
  });

  await test.step('Undo takes back the last move in one step, then the one before', async () => {
    await toast(page, 'Moved to In Progress').getByRole('button', { name: 'Undo' }).click();
    await expect(titles(page, 'To Do')).toHaveText(['Three', 'One', 'Two']);
    await expect(titles(page, 'In Progress')).toHaveCount(0);
  });

  await test.step('Esc in the middle of a drag puts it back', async () => {
    const a = await middle(card(page, 'Two'));
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(a.x + 10, a.y + 10, { steps: 2 });
    const to = await endOf(page, 'Review')();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('.plan-ghost')).toHaveCount(0);
    await expect(titles(page, 'To Do')).toHaveText(['Three', 'One', 'Two']);
    await expect(titles(page, 'Review')).toHaveCount(0);
  });

  await test.step('moves are saved', async () => {
    await page.reload();
    await sidebar(page).waitFor();
    await expect(titles(page, 'To Do')).toHaveText(['Three', 'One', 'Two']);
  });
});

test('columns: dragged by their header, moved with Alt and the arrows, folded to a strip', async ({ page }) => {
  await openPlan(page);
  await startBoard(page, 'To Do', ['Alpha', 'Beta']);

  await test.step('a header dragged to the front', async () => {
    const head = lane(page, 'Review').locator('.head');
    await drag(page, head, async () => {
      const b = (await board(page).boundingBox())!;
      return { x: b.x + 70, y: b.y + 30 };
    });
    await expect(columnNames(page)).toHaveText(['Review', 'To Do', 'In Progress', 'Done']);
    await toast(page, 'Moved “Review”').getByRole('button', { name: 'Undo' }).click();
    await expect(columnNames(page)).toHaveText(['To Do', 'In Progress', 'Review', 'Done']);
  });

  await test.step('dragged along the board, a column lands in its place: one of each, kept the same element, the board not snapped aside', async () => {
    const ids = () => board(page).locator('section[data-lane]').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.lane));
    const before = await ids();
    expect(before).toEqual(['plan-col-todo', 'plan-col-doing', 'plan-col-review', 'plan-col-done']);
    // The element dragged is marked, to see it's the same one after (not taken out and made again).
    await lane(page, 'To Do').evaluate((el) => el.setAttribute('data-kept', ''));
    const scroll = await board(page).evaluate((el) => el.scrollLeft);
    await drag(page, lane(page, 'To Do').locator('.head'), async () => {
      const r = (await lane(page, 'Review').boundingBox())!;
      return { x: r.x + r.width * 0.75, y: r.y + 20 };
    }, async () => {
      // While it's dragged, it's still there once, hidden as the gap.
      await expect(board(page).locator('section[data-lane="plan-col-todo"]')).toHaveCount(1);
      await expect(board(page).locator('.cell.gap')).toHaveCount(1);
    });
    await expect(columnNames(page)).toHaveText(['In Progress', 'Review', 'To Do', 'Done']);
    const after = await ids();
    expect(after).toEqual(['plan-col-doing', 'plan-col-review', 'plan-col-todo', 'plan-col-done']);
    expect(new Set(after).size, 'exactly one column element per id').toBe(after.length);
    await expect(board(page).locator('.cell.gap')).toHaveCount(0);
    await expect(lane(page, 'To Do')).toHaveAttribute('data-kept', '');
    expect(await board(page).evaluate((el) => el.scrollLeft)).toBe(scroll);
    await toast(page, 'Moved “To Do”').getByRole('button', { name: 'Undo' }).click();
    await expect(columnNames(page)).toHaveText(['To Do', 'In Progress', 'Review', 'Done']);
  });

  await test.step('Alt+Right and Alt+Left on a focused header', async () => {
    await lane(page, 'To Do').locator('.head').focus();
    await page.keyboard.press('Alt+ArrowRight');
    await expect(columnNames(page)).toHaveText(['In Progress', 'To Do', 'Review', 'Done']);
    await expect(lane(page, 'To Do').locator('.head')).toBeFocused();
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(columnNames(page)).toHaveText(['To Do', 'In Progress', 'Review', 'Done']);
    await expect(boardName(page), 'Alt+Left is not Back here').toHaveText('My plan');
  });

  await test.step('Alt and the arrows move a focused card, and Undo puts it back', async () => {
    await card(page, 'Beta').focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(titles(page, 'To Do')).toHaveText(['Beta', 'Alpha']);
    await expect(card(page, 'Beta')).toBeFocused();
    await page.keyboard.press('Alt+ArrowRight');
    await expect(titles(page, 'In Progress')).toHaveText(['Beta']);
    await expect(card(page, 'Beta')).toBeFocused();
    await toast(page, 'Moved to In Progress').getByRole('button', { name: 'Undo' }).click();
    await expect(titles(page, 'To Do')).toHaveText(['Beta', 'Alpha']);
  });

  await test.step('a column folds to a 44px strip with its count, and opens again', async () => {
    await columnMenu(page, 'To Do');
    await menuItem(page, 'Collapse').click();
    const rail = board(page).locator('section.lane.rail');
    await expect(rail).toHaveCount(1);
    await expect(rail.locator('.rail-name')).toHaveText('To Do');
    await expect(rail.locator('.count')).toHaveText('2');
    await expect.poll(async () => Math.round((await rail.boundingBox())!.width)).toBe(44);
    await rail.getByRole('button', { name: 'Expand To Do' }).click();
    await expect(titles(page, 'To Do')).toHaveText(['Beta', 'Alpha']);
  });

  await test.step('a column added, renamed; the last Done column can’t go', async () => {
    await board(page).getByRole('button', { name: 'Add column' }).click();
    await answer(page, 'Waiting');
    await expect(columnNames(page)).toHaveText(['To Do', 'In Progress', 'Review', 'Waiting', 'Done']);
    await columnMenu(page, 'Waiting');
    await menuItem(page, 'Rename…').click();
    await answer(page, 'Blocked');
    await expect(columnNames(page)).toHaveText(['To Do', 'In Progress', 'Review', 'Blocked', 'Done']);
    await columnMenu(page, 'Done');
    await expect(menuItem(page, 'Delete column')).toBeDisabled();
    await page.keyboard.press('Escape');
    await columnMenu(page, 'Blocked');
    await menuItem(page, 'Delete column').click();
    await expect(columnNames(page)).toHaveText(['To Do', 'In Progress', 'Review', 'Done']);
  });
});

test('filters, and Done keeping to its latest six or out of sight', async ({ page }) => {
  await openPlan(page);
  await page.getByRole('button', { name: 'Load sample study board' }).click();
  await expect(titles(page, 'To Do')).toHaveText(['History essay', 'Read chapter 4', 'Review flashcards']);

  await test.step('Done shows six, then “Show N more”', async () => {
    await quickAdd(page, 'Done', ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7']);
    await expect(lane(page, 'Done').locator('.count')).toHaveText('8');
    await expect(titles(page, 'Done')).toHaveCount(6);
    await lane(page, 'Done').getByRole('button', { name: 'Show 2 more' }).click();
    await expect(titles(page, 'Done')).toHaveCount(8);
    await lane(page, 'Done').getByRole('button', { name: 'Show less' }).click();
    await expect(titles(page, 'Done')).toHaveCount(6);
  });

  await test.step('a finished card goes to the top of Done, its key struck through', async () => {
    await card(page, 'Review flashcards').getByRole('checkbox', { name: 'Mark as done' }).click();
    await expect(titles(page, 'Done').first()).toHaveText('Review flashcards');
    await expect(card(page, 'Review flashcards').locator('.key')).toHaveClass(/struck/);
    await expect(titles(page, 'To Do')).toHaveText(['History essay', 'Read chapter 4']);
  });

  await test.step('Hide done', async () => {
    await page.locator('.plan .filters').getByRole('button', { name: 'Hide done' }).click();
    await expect(titles(page, 'Done')).toHaveCount(0);
    await expect(lane(page, 'Done').getByRole('button', { name: '9 done cards hidden' })).toBeVisible();
    await page.locator('.plan .filters').getByRole('button', { name: 'Hide done' }).click();
    await expect(titles(page, 'Done')).toHaveCount(6);
  });

  await test.step('search by words', async () => {
    await page.locator('.plan .filters input').fill('chapter');
    await expect(board(page).locator('[data-card] .title')).toHaveText(['Read chapter 4']);
    await page.locator('.plan .filters').getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.locator('.plan .filters input')).toHaveValue('');
  });

  await test.step('priority', async () => {
    await openMenu(page, page.locator('.plan .filters').getByRole('button', { name: 'Priority' }));
    await menuItem(page, 'High').click();
    await expect(board(page).locator('[data-card] .title')).toHaveText(['History essay']);
    await page.locator('.plan .filters').getByRole('button', { name: 'Clear filters' }).click();
  });

  await test.step('due this week', async () => {
    await page.locator('.plan .filters').getByRole('button', { name: 'Due this week' }).click();
    // Due in 2 and 4 days and today, and the lab report, late and still open; the rest have no date.
    await expect(board(page).locator('[data-card] .title')).toHaveText(['History essay', 'Read chapter 4', 'Problem set 3', 'Lab report']);
    await page.locator('.plan .filters').getByRole('button', { name: 'Clear filters' }).click();
  });

  await test.step('course', async () => {
    await openMenu(page, page.locator('.plan .filters').getByRole('button', { name: 'Course' }));
    await menuItem(page, 'Biology').click();
    // Review flashcards was finished above: it's in Done now.
    await expect(board(page).locator('[data-card] .title')).toHaveText(['Read chapter 4', 'Lab report', 'Review flashcards']);
    await expect(lane(page, 'In Progress').locator('.empty')).toHaveText('No cards match');
    await page.locator('.plan .filters').getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.locator('.plan .filters').getByRole('button', { name: 'Clear filters' })).toHaveCount(0);
  });

  await test.step('an overdue date in red with its sign, today in bold', async () => {
    const overdue = card(page, 'Lab report').locator('.due');
    await expect(overdue).toHaveClass(/overdue/);
    await expect(overdue.locator('[data-icon="alert"]')).toHaveCount(1);
    await expect(card(page, 'Problem set 3').locator('.due')).toHaveClass(/today/);
    await expect(card(page, 'Problem set 3').locator('.due')).toHaveText('Today');
  });
});

test('assignments pulled from Study Hub: badged, placed by status, and dragging one changes its status', async ({ page }) => {
  await openPlan(page);
  await firstCard(page).click();
  await page.keyboard.press('Escape');

  const popover = page.locator('.pull.popover');

  await test.step('the list: open assignments not yet on the board, by course', async () => {
    await page.locator('.plan .top').getByRole('button', { name: 'Pull assignments' }).click();
    await expect(popover).toBeVisible();
    expect(Math.round((await popover.boundingBox())!.width)).toBe(400);
    // Every open one has a course: no "No course" chip.
    await expect(popover.locator('.chips .chip')).toHaveText(['All courses', 'Biology', 'History', 'Computer Science']);
    // Soonest due first, as in Study Hub.
    await expect(popover.locator('.row .title')).toHaveText([
      'Essay outline',
      'Read chapter 4',
      'Lab report: osmosis',
      'Problem set 3',
      'Group project proposal',
      'Flashcards for quiz',
    ]);
    await popover.locator('.chip', { hasText: 'History' }).click();
    await expect(popover.locator('.row .title')).toHaveText(['Essay outline', 'Read chapter 4']);
    await popover.getByRole('button', { name: 'Select all' }).click();
    await popover.locator('.chip', { hasText: 'Biology' }).click();
    await popover.getByRole('checkbox').first().check();
    await popover.getByRole('button', { name: 'Add 3 to board' }).click();
    await expect(popover).toHaveCount(0);
    await expect(toast(page, '3 assignments added')).toBeVisible();
  });

  await test.step('each lands in the column of its status, marked as an assignment', async () => {
    await expect(titles(page, 'To Do')).toHaveText(['Essay outline', 'Read chapter 4']);
    await expect(titles(page, 'In Progress')).toHaveText(['Lab report: osmosis']);
    const badge = card(page, 'Lab report: osmosis').locator('.badge');
    await expect(badge).toHaveText('Assignment');
    await expect(badge.locator('[data-icon="assignment"]')).toHaveCount(1);
    await expect(card(page, 'Lab report: osmosis')).toContainText('Biology');
  });

  await test.step('pulled ones leave the list', async () => {
    await page.locator('.plan .top').getByRole('button', { name: 'Pull assignments' }).click();
    await expect(popover.locator('.row .title')).toHaveText(['Problem set 3', 'Group project proposal', 'Flashcards for quiz']);
    await page.keyboard.press('Escape');
    await expect(popover).toHaveCount(0);
  });

  await test.step('dragged to Done, the assignment is done; to In Progress, it is started', async () => {
    await drag(page, card(page, 'Read chapter 4'), topOf(page, 'Done'));
    await expect(titles(page, 'Done')).toHaveText(['Read chapter 4']);
    await expect.poll(() => statusOf(page, 'Read chapter 4')).toBe('done');
    await expect(card(page, 'Read chapter 4').locator('.key')).toHaveClass(/struck/);
    await drag(page, card(page, 'Read chapter 4'), endOf(page, 'In Progress'));
    await expect(titles(page, 'In Progress')).toHaveText(['Lab report: osmosis', 'Read chapter 4']);
    await expect.poll(() => statusOf(page, 'Read chapter 4')).toBe('doing');
    await toast(page, 'Moved to In Progress').getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => statusOf(page, 'Read chapter 4')).toBe('done');
  });

  await test.step('finished in Study Hub, it moves to Done here', async () => {
    await page.evaluate(async () => {
      const { planner } = await import('/src/lib/planner.svelte.ts' as string);
      const a = planner.assignments.find((x: { title: string }) => x.title === 'Essay outline');
      await planner.updateAssignment(a.id, { status: 'done' }, { immediate: true });
    });
    await expect(titles(page, 'Done')).toContainText(['Essay outline']);
  });
});

test('the card panel opens beside the board and edits the card; a linked card points to Study Hub', async ({ page }) => {
  await openPlan(page);
  await firstCard(page).click();
  await page.keyboard.press('Escape');

  await test.step('New card: an untitled card on top of To Do, open beside the board', async () => {
    await page.locator('.plan .top').getByRole('button', { name: 'New card' }).click();
    await expect(inspector(page)).toBeVisible();
    expect(Math.round((await inspector(page).boundingBox())!.width)).toBe(380);
    await expect(inspector(page).locator('.linked')).toHaveCount(0);
    await inspector(page).locator('textarea.title').fill('Write the summary');
    await expect(titles(page, 'To Do')).toHaveText(['Write the summary']);
  });

  await test.step('its fields show on the card', async () => {
    await inspector(page).getByRole('radio', { name: 'High' }).click();
    await expect(card(page, 'Write the summary').locator('svg[aria-label="High priority"]')).toHaveCount(1);
    await inspector(page).locator('input.points').fill('3');
    await inspector(page).locator('input.points').press('Tab');
    await expect(card(page, 'Write the summary').locator('.points')).toHaveText('3 pt');
    const item = inspector(page).getByRole('textbox', { name: 'Add an item' });
    for (const text of ['Read', 'Draft', 'Edit']) {
      await item.fill(text);
      await item.press('Enter');
    }
    await inspector(page).getByRole('checkbox', { name: 'Read' }).check();
    await expect(card(page, 'Write the summary')).toContainText('1/3');
    await openMenu(page, inspector(page).locator('.pick', { hasText: 'No estimate' }));
    await menuItem(page, '45m').click();
    await expect(card(page, 'Write the summary')).toContainText('45m');
  });

  await test.step('it doesn’t block the board: another card opens in it', async () => {
    await quickAdd(page, 'Review', ['Check citations']);
    await card(page, 'Check citations').click();
    await expect(inspector(page).locator('textarea.title')).toHaveValue('Check citations');
    await card(page, 'Write the summary').click();
    await expect(inspector(page).locator('textarea.title')).toHaveValue('Write the summary');
  });

  await test.step('Column moves it, and Esc closes the panel', async () => {
    await openMenu(page, inspector(page).locator('.pick').first());
    await menuItem(page, 'Done').click();
    await expect(titles(page, 'Done')).toHaveText(['Write the summary']);
    await inspector(page).locator('textarea.title').focus();
    await page.keyboard.press('Escape');
    await expect(inspector(page)).toHaveCount(0);
  });

  await test.step('a linked card: “Linked to Study Hub”, and Open shows the assignment', async () => {
    await page.locator('.plan .top').getByRole('button', { name: 'Pull assignments' }).click();
    await page.locator('.pull.popover .row', { hasText: 'Problem set 3' }).getByRole('checkbox').check();
    await page.locator('.pull.popover').getByRole('button', { name: 'Add 1 to board' }).click();
    await card(page, 'Problem set 3').click();
    await expect(inspector(page).locator('.linked')).toContainText('Linked to Study Hub');
    await expect(inspector(page).locator('input.points'), 'points are for cards of your own').toHaveCount(0);
    await inspector(page).locator('textarea.title').fill('Problem set 3 (all)');
    await expect.poll(() => statusOf(page, 'Problem set 3 (all)')).toBe('todo');
    await inspector(page).locator('.linked').getByRole('button', { name: 'Open' }).click();
    await expect(page.locator('.sheet input.title')).toHaveValue('Problem set 3 (all)');
  });
});
