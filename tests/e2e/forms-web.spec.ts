// Forms on the web, through the real relay in test mode (playwright.config.ts starts it): a form
// view is shared, someone who isn't signed in answers it in another page, the app collects the
// answer into a row, a changed form shows Update, and Stop sharing takes the link down.
import type { Page } from '@playwright/test';
import { test, expect, open, MOD } from './fixtures';
import { FakeCloud } from './fake-cloud';
import { RELAY_URL } from './relay';

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Share form to web' });

/** Stops sharing from the sheet and confirms, if the form is shared. */
async function stopSharing(page: Page) {
  const stop = sheet(page).getByRole('button', { name: 'Stop sharing', exact: true });
  if (!(await stop.isVisible().catch(() => false))) return;
  await stop.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stop sharing' }).click();
  await expect(sheet(page).getByRole('button', { name: 'Share', exact: true })).toBeVisible();
}

/** Signed in, with Share to web on and the test relay as the server. */
async function signedIn(page: Page) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const cloud = new FakeCloud();
  const user = cloud.addUser({ email: 'ana@example.com', name: 'Ana Lima', username: 'ana' });
  await cloud.attach(page.context(), { email: 'ana@example.com', name: 'Ana Lima' });
  cloud.signIn(page.context(), user);
  await page.addInitScript((url) => {
    const w = window as unknown as Record<string, unknown>;
    w.__publishBeta = true;
    w.__assistantUrl = url;
  }, RELAY_URL);
  await open(page);
}

test('a form on the web: share, answer, collect into a row, update, stop', async ({ page }) => {
  await signedIn(page);

  // A database with a form view of its own.
  await page.locator('.sidebar .create').getByRole('button', { name: 'New database' }).click();
  await page.click('.tile:has-text("Tasks")');
  await page.waitForTimeout(500);
  await page.keyboard.type('Homework');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  await page.click('.add-view');
  await page.getByRole('menuitem', { name: /^Form/ }).click();
  await expect(page.locator('.f-title')).toHaveText('Homework');

  let reader: Page | null = null;
  try {
    await page.getByRole('button', { name: 'Share to Web…' }).click();
    // What is promised, and what the web can't ask (the Course question).
    await expect(sheet(page).getByText('Answers are kept on the server, not encrypted, until this app adds them to the database.')).toBeVisible();
    await expect(sheet(page).getByText("1 question can't be asked on the web.")).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Share', exact: true }).click();
    const link = sheet(page).getByLabel('Public link');
    await expect(link).toHaveText(/^http:\/\/pages\.localhost:\d+\/f\/[a-z0-9]{20}$/);
    const url = (await link.textContent())!;

    // Anyone answers it, signed in or not.
    reader = await page.context().newPage();
    expect((await reader.goto(url))?.status()).toBe(200);
    await expect(reader.locator('h1')).toHaveText('Homework');
    await reader.getByLabel('Task').fill('Read chapter 4');
    await reader.getByLabel('In progress').check();
    await reader.getByLabel('Due').fill('2026-12-24');
    await reader.getByLabel('High').check();
    await reader.getByRole('button', { name: 'Submit' }).click();
    await expect(reader).toHaveURL(/\/f\/[a-z0-9]{20}\/done$/);

    // The app collects it: a row with the answers.
    await sheet(page).getByRole('button', { name: 'Collect now' }).click();
    await expect(sheet(page).getByText('No answers waiting')).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Close' }).click();
    await page.click('.tab:has-text("All tasks")');
    const row = page.locator('.td[data-c="0"]', { hasText: 'Read chapter 4' });
    await expect(row).toHaveCount(1);
    const at = Number(await row.getAttribute('data-r'));
    await expect(page.locator(`.td[data-r="${at}"][data-c="1"]`)).toContainText('In progress');
    await expect(page.locator(`.td[data-r="${at}"][data-c="3"]`)).toContainText('High');

    // Closed to answers and open again.
    await page.click('.tab:has-text("Form")');
    await page.getByRole('button', { name: 'Share to Web…' }).click();
    const accepting = sheet(page).getByRole('switch', { name: 'Accepting answers' });
    await accepting.click();
    await expect(accepting).toHaveAttribute('aria-checked', 'false');
    await accepting.click();
    await expect(accepting).toHaveAttribute('aria-checked', 'true');
    await expect(sheet(page).getByText('Up to date')).toBeVisible();

    // The form changes: Update is the main button, and puts the change on the web.
    await sheet(page).getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Edit form' }).click();
    await page.getByRole('textbox', { name: 'Form title' }).fill('Homework sign-up');
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Share to Web…' }).click();
    await expect(sheet(page).getByText('Changes not shared')).toBeVisible();
    await expect(sheet(page).getByRole('button', { name: 'Update', exact: true })).toHaveClass(/primary/);
    await sheet(page).getByRole('button', { name: 'Update', exact: true }).click();
    await expect(sheet(page).getByText('Up to date')).toBeVisible();
    await expect(sheet(page).getByRole('button', { name: 'Update', exact: true })).not.toHaveClass(/primary/);
    await reader.goto(url);
    await expect(reader.locator('h1')).toHaveText('Homework sign-up');

    // Settings lists it. (A closed sheet fades out for a moment, link and all: let it go first.)
    await sheet(page).getByRole('button', { name: 'Close' }).click();
    await expect(sheet(page)).toBeHidden();
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByRole('tablist', { name: 'Settings' }).getByRole('tab').first().click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings.getByText('Forms on the web')).toBeVisible();
    await expect(settings.getByText(url)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();

    // Stop sharing: the link goes.
    await page.getByRole('button', { name: 'Share to Web…' }).click();
    await stopSharing(page);
    const gone = await reader.goto(`${url}?again`);
    expect(gone?.status()).toBe(404);
  } finally {
    // A run that stopped half way must not leave the form on the web.
    if (!(await sheet(page).isVisible().catch(() => false))) {
      await page.getByRole('button', { name: 'Share to Web…' }).click({ timeout: 2000 }).catch(() => {});
    }
    await stopSharing(page).catch(() => {});
    await reader?.close();
  }
});

test('a form’s questions in its own words: settings, dragging, checks on the web, the thanks, a closed form', async ({ page }) => {
  await signedIn(page);

  // A reading list (title, text, choices, stars, many choices, a number, a date) with an email and a yes-or-no property more.
  await page.locator('.sidebar .create').getByRole('button', { name: 'New database' }).click();
  await page.click('.tile:has-text("Reading list")');
  await page.waitForTimeout(500);
  await page.keyboard.type('Book club');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  await page.evaluate(async () => {
    const { databases } = await import('/src/lib/databases.svelte.ts' as string);
    const { store } = await import('/src/lib/store.svelte.ts' as string);
    const db = Object.keys(databases.schemas).find((id) => store.byId.get(id)?.title === 'Book club')!;
    await databases.addProperty(db, 'email', { name: 'Email' });
    await databases.addProperty(db, 'checkbox', { name: 'I agree to the club rules' });
  });
  await page.click('.add-view');
  await page.getByRole('menuitem', { name: /^Form/ }).click();
  await expect(page.locator('.f-title')).toHaveText('Book club');

  const question = (label: string) => page.locator('.form .q', { has: page.locator('.q-label', { hasText: label }) });
  /** The questions' words in order, without the required mark. */
  const labels = () =>
    page.locator('.form .q-label').evaluateAll((els) =>
      els.map((el) =>
        Array.from(el.childNodes)
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent)
          .join('')
          .trim(),
      ),
    );
  const settings = page.getByRole('dialog', { name: 'Question settings' });

  await page.getByRole('button', { name: 'Edit form' }).click();
  // The number question in its own words, with help and limits.
  await question('Pages').getByRole('button', { name: 'Question settings' }).click();
  await settings.getByLabel('Question', { exact: true }).fill('How many pages?');
  await settings.getByLabel('Help text').fill('Roughly is fine.');
  await settings.getByLabel('Placeholder').fill('300');
  await settings.getByLabel('Minimum').fill('1');
  await settings.getByLabel('Maximum').fill('2000');
  await expect(settings.getByText('Asks for Pages (Number)')).toBeVisible();
  // Limits that contradict each other say so.
  await settings.getByLabel('Minimum').fill('3000');
  await expect(settings.getByRole('alert')).toHaveText('The minimum is more than the maximum, so neither is used.');
  await settings.getByLabel('Minimum').fill('1');
  await expect(settings.getByRole('alert')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expect(question('How many pages?').locator('.hint')).toHaveText('Roughly is fine.');
  await expect(question('How many pages?').locator('input')).toHaveAttribute('placeholder', '300');

  // A box that must be ticked.
  await question('I agree to the club rules').getByRole('switch', { name: 'Required' }).click();

  // Dragged by its handle, a question takes another's place (both in view: Playwright would scroll
  // between two far apart in the middle of the drag); the arrows still move one from the keyboard.
  expect((await labels()).slice(0, 3)).toEqual(['Title', 'Author', 'Status']);
  await page.locator('.f-title-input').scrollIntoViewIfNeeded();
  await question('Status').locator('.grip').dragTo(question('Title'), { targetPosition: { x: 120, y: 4 } });
  await expect.poll(labels).toEqual(['Status', 'Title', 'Author', 'Rating', 'Genre', 'How many pages?', 'Finished', 'Email', 'I agree to the club rules']);
  // Onto the lower half of a question: after it.
  const author = (await question('Author').boundingBox())!;
  await question('Title').locator('.grip').dragTo(question('Author'), { targetPosition: { x: 120, y: author.height - 6 } });
  await expect.poll(async () => (await labels()).slice(0, 3)).toEqual(['Status', 'Author', 'Title']);
  await question('Status').getByRole('button', { name: 'Move down' }).click();
  await expect.poll(async () => (await labels()).slice(0, 3)).toEqual(['Author', 'Status', 'Title']);

  // What the web page says after an answer.
  await page.getByRole('textbox', { name: 'Thank-you message' }).fill('Thanks for joining the book club!');
  await page.getByRole('switch', { name: 'Offer to send another answer' }).click();
  await page.getByRole('button', { name: 'Done' }).click();

  // The app's own form checks the same things.
  await page.locator('#ff-title').fill('Dune');
  await question('How many pages?').locator('input').fill('5000');
  await page.locator('.form button[type=submit]').click();
  await expect(question('How many pages?').locator('.error')).toHaveText('Enter a number from 1 to 2,000');
  await expect(question('I agree to the club rules').locator('.error')).toHaveText('Turn this on to submit');
  await question('How many pages?').locator('input').fill('');
  await page.locator('#ff-title').fill('');

  let reader: Page | null = null;
  try {
    await page.getByRole('button', { name: 'Share to Web…' }).click();
    await sheet(page).getByRole('button', { name: 'Share', exact: true }).click();
    const link = sheet(page).getByLabel('Public link');
    await expect(link).toHaveText(/\/f\/[a-z0-9]{20}$/);
    const url = (await link.textContent())!;

    reader = await page.context().newPage();
    await reader.goto(url);
    const pages = reader.getByLabel('How many pages?');
    await expect(pages).toHaveAttribute('type', 'number');
    await expect(pages).toHaveAttribute('min', '1');
    await expect(pages).toHaveAttribute('max', '2000');
    await expect(pages).toHaveAttribute('placeholder', '300');
    await expect(reader.getByText('Roughly is fine.')).toBeVisible();
    // The questions in the order they were dragged to.
    const order = await reader.locator('form > .q').evaluateAll((qs) => qs.map((q) => (q.querySelector(':scope > label, :scope > legend')?.firstChild?.textContent ?? '').trim()));
    expect(order.slice(0, 3)).toEqual(['Author', 'Status', 'Title']);
    // The field nobody sees is off the page.
    const trap = (await reader.locator('input[name="website"]').boundingBox())!;
    expect(trap.x + trap.width).toBeLessThan(0);

    // The browser checks before sending: nothing goes while a number is out of its limits.
    await reader.getByLabel('Title').fill('Dune');
    await pages.fill('5000');
    await reader.getByRole('button', { name: 'Submit' }).click();
    await expect(reader).toHaveURL(url);
    expect(await pages.evaluate((el: HTMLInputElement) => el.validity.rangeOverflow)).toBe(true);

    // Without the browser's checks (an old browser, a robot), the server checks and says what is wrong.
    await reader.locator('form').evaluate((f: HTMLFormElement) => (f.noValidate = true));
    await reader.getByRole('button', { name: 'Submit' }).click();
    await expect(reader.locator('.summary')).toContainText('Please check 2 answers.');
    await expect(reader.locator('.summary a')).toHaveText(['How many pages?', 'I agree to the club rules']);
    await expect(reader.locator('#q-pages-error')).toHaveText('Enter a number from 1 to 2000');
    await expect(reader.getByText('Check this box to send your answer')).toBeVisible();
    await expect(reader.getByLabel('Title')).toHaveValue('Dune');

    await pages.fill('412');
    await reader.getByLabel('I agree to the club rules').check();
    await reader.getByLabel('Email').fill('ana@example.com');
    await reader.getByRole('button', { name: 'Submit' }).click();
    await expect(reader).toHaveURL(/\/done$/);
    await expect(reader.getByText('Thanks for joining the book club!')).toBeVisible();
    await expect(reader.getByRole('link', { name: 'Send another answer' })).toHaveCount(0);

    // Collected: the sheet counts what was added.
    await sheet(page).getByRole('button', { name: 'Collect now' }).click();
    await expect(sheet(page).getByText('No answers waiting')).toBeVisible();
    await expect(sheet(page).getByText('1 answer added to the database so far')).toBeVisible();

    // Closed: a polite page, and an answer from a page opened before it closed is refused.
    const late = await page.context().newPage();
    await late.goto(url);
    await late.getByLabel('Title').fill('Late');
    await late.getByLabel('I agree to the club rules').check();
    await sheet(page).getByRole('switch', { name: 'Accepting answers' }).click();
    await expect(sheet(page).getByRole('switch', { name: 'Accepting answers' })).toHaveAttribute('aria-checked', 'false');
    await reader.goto(url);
    await expect(reader.getByText('This form isn’t taking answers right now.')).toBeVisible();
    await expect(reader.locator('form')).toHaveCount(0);
    const [refused] = await Promise.all([late.waitForResponse((r) => r.request().method() === 'POST'), late.getByRole('button', { name: 'Submit' }).click()]);
    expect(refused.status()).toBe(403);
    await expect(late.getByText('This form isn’t taking answers right now.')).toBeVisible();
    await late.close();

    // The row has the answers.
    await sheet(page).getByRole('button', { name: 'Close' }).click();
    await page.click('.tab:has-text("Table")');
    const row = page.locator('.td[data-c="0"]', { hasText: 'Dune' });
    await expect(row).toHaveCount(1);
  } finally {
    if (!(await sheet(page).isVisible().catch(() => false))) {
      await page.click('.tab:has-text("Form")').catch(() => {});
      await page.getByRole('button', { name: 'Share to Web…' }).click({ timeout: 2000 }).catch(() => {});
    }
    await stopSharing(page).catch(() => {});
    await reader?.close();
  }
});
