import { expect, test, type Page } from '@playwright/test';

/**
 * Acceptance flows against the demo engine (no Supabase required).
 * Two pages in one browser context model two devices on the same origin:
 * the demo backend syncs via BroadcastChannel + localStorage, while each
 * page keeps its own guest identity in sessionStorage.
 */

async function createRoom(page: Page, nickname: string): Promise<string> {
  await page.goto('/create');
  await page.getByLabel('Your nickname').fill(nickname);
  await page.getByRole('button', { name: /^create room$/i }).click();
  await page.waitForURL(/\/room\//);
  const codeEl = page.getByRole('button', { name: /copy room code/i });
  await expect(codeEl).toBeVisible();
  // aria-label carries the spaced code, e.g. "Copy room code D 4 K 7 P 2".
  const label = (await codeEl.getAttribute('aria-label')) ?? '';
  return label.replace(/copy room code/i, '').replace(/[^A-Z2-9]/g, '');
}

async function joinByCode(page: Page, code: string, nickname: string) {
  await page.goto('/join');
  await page.getByLabel('Room code').fill(code);
  await page.getByLabel('Your nickname').fill(nickname);
  await page.getByRole('button', { name: /^join room$/i }).click();
}

/** Interact with whatever input the current round shows, then lock in. */
async function answerRound(page: Page) {
  const submit = page.getByRole('button', { name: /lock in my answer|update my answer/i });
  await submit.waitFor({ state: 'visible', timeout: 20_000 });

  const radios = page.getByRole('radio');
  const slider = page.getByRole('slider');
  const textbox = page.getByRole('textbox');
  if (await radios.count()) {
    await radios.first().click();
  } else if (await slider.count()) {
    await slider.first().focus();
    await page.keyboard.press('ArrowRight');
  } else if (await textbox.count()) {
    await textbox.first().fill('A perfectly reasonable answer!');
  } else {
    // ranked_choice: nudge the first item down to create a draft
    await page.getByRole('button', { name: /move .* down/i }).first().click();
  }
  await submit.click();
}

test('two players join by code, play privately, reveal and recap', async ({ browser }) => {
  const context = await browser.newContext();
  const host = await context.newPage();
  const guest = await context.newPage();

  const code = await createRoom(host, 'HostPlayer');
  expect(code).toHaveLength(6);

  await joinByCode(guest, code, 'GuestPlayer');
  await guest.waitForURL(/\/room\//);

  // Both ready → host starts.
  await host.getByRole('button', { name: /i'm ready/i }).click();
  await guest.getByRole('button', { name: /i'm ready/i }).click();
  await expect(host.getByText(/both ready/i)).toBeVisible();
  await host.getByRole('button', { name: /start game/i }).click();
  await host.waitForURL(/\/play\//);
  await guest.waitForURL(/\/play\//);

  // Round 1: host locks in; guest must NOT see the answer content.
  await answerRound(host);
  await expect(host.getByText(/locked in:/i)).toBeVisible();
  await expect(guest.getByText(/locked in — answer hidden until reveal/i)).toBeVisible();

  // Guest answers → atomic reveal for both.
  await answerRound(guest);
  await expect(host.getByText(/you matched|different picks/i)).toBeVisible();
  await expect(guest.getByText(/you matched|different picks/i)).toBeVisible();

  // Remaining rounds (built-in Choice Battle has 10).
  for (let round = 2; round <= 10; round++) {
    await host.getByRole('button', { name: /^next round$/i }).click();
    await answerRound(host);
    await answerRound(guest);
    await expect(host.getByText(/you matched|different picks/i)).toBeVisible();
  }

  await host.getByRole('button', { name: /finish & see recap/i }).click();
  await host.waitForURL(/\/recap\//);
  await expect(host.getByText(/session recap/i)).toBeVisible();
  await expect(host.getByText(/rounds revealed/i)).toBeVisible();

  // Refresh survives: recap is still there after reload.
  await host.reload();
  await expect(host.getByText(/session recap/i)).toBeVisible();

  await context.close();
});

test('third player cannot join a full room', async ({ browser }) => {
  const context = await browser.newContext();
  const host = await context.newPage();
  const code = await createRoom(host, 'HostTwo');

  const guest = await context.newPage();
  await joinByCode(guest, code, 'GuestTwo');
  await guest.waitForURL(/\/room\//);

  const third = await context.newPage();
  await joinByCode(third, code, 'ThirdWheel');
  await expect(third.getByText(/already has two players/i)).toBeVisible();
  // Still on the join page — never admitted.
  expect(third.url()).toContain('/join');

  await context.close();
});

test('invite link joins the same room', async ({ browser }) => {
  const context = await browser.newContext();
  const host = await context.newPage();
  await createRoom(host, 'LinkHost');

  // Grab the invite link from the lobby share card.
  const linkBtn = host.getByRole('button', { name: /copy invite link/i });
  await expect(linkBtn).toBeVisible();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await linkBtn.click();
  const inviteUrl = await host.evaluate(() => navigator.clipboard.readText());
  expect(inviteUrl).toContain('/join?invite=');

  const guest = await context.newPage();
  await guest.goto(inviteUrl);
  await guest.getByLabel('Your nickname').fill('LinkGuest');
  await guest.getByRole('button', { name: /^join room$/i }).click();
  await guest.waitForURL(/\/room\//);
  await expect(guest.getByText('LinkGuest')).toBeVisible();

  await context.close();
});
