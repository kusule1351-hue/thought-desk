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

test('a form on the web: share, answer, collect into a row, update, stop', async ({ page }) => {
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

  // A database with a form view of its own.
  await page.click('.section-head:has-text("Databases") .section-add', { force: true });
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
    await expect(sheet(page).getByText('The web form matches this form.')).toBeVisible();

    // The form changes: Update is the main button, and puts the change on the web.
    await sheet(page).getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Edit form' }).click();
    await page.getByRole('textbox', { name: 'Form title' }).fill('Homework sign-up');
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Share to Web…' }).click();
    await expect(sheet(page).getByText('This form has changed since you shared it.')).toBeVisible();
    await expect(sheet(page).getByRole('button', { name: 'Update', exact: true })).toHaveClass(/primary/);
    await sheet(page).getByRole('button', { name: 'Update', exact: true }).click();
    await expect(sheet(page).getByText('The web form matches this form.')).toBeVisible();
    await reader.goto(url);
    await expect(reader.locator('h1')).toHaveText('Homework sign-up');

    // Settings lists it.
    await sheet(page).getByRole('button', { name: 'Close' }).click();
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByRole('tablist', { name: 'Settings' }).getByRole('tab').first().click();
    const settings = page.getByRole('dialog');
    await expect(settings.getByText('Forms on the web')).toBeVisible();
    await expect(settings.getByText(url)).toBeVisible();
    await page.keyboard.press('Escape');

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
