// Signed-in flows on the built site, against a fake Supabase backed by the real schema
// (e2e/fake-supabase.mjs). Two browser contexts play two players.
import {test, expect, prepare, cspViolations} from './fixtures.mjs';
import {createFakeSupabase} from './fake-supabase.mjs';

test.describe.configure({mode: 'serial'});
test.skip(({isMobile}) => isMobile, 'covered once, on desktop');

async function playerPage(browser, fake) {
  const context = await browser.newContext({permissions: ['clipboard-read', 'clipboard-write']});
  const page = await prepare(await context.newPage());
  await page.route('**/*', route => fake.handle(route)); // registered last, so it runs first
  return page;
}

async function signIn(page, email, password = 'test-password-123') {
  await page.goto('/');
  await page.locator('#welcome-signin').click();
  const form = page.locator('#welcome-auth form');
  await form.getByLabel('Email').fill(email);
  await form.getByLabel('Password').fill(password);
  await form.getByRole('button', {name: 'Sign in', exact: true}).click();
}

async function finishProfileSetup(page, name) {
  const dialog = page.locator('#profile-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('#profile-content input').first().fill(name);
  await dialog.locator('#profile-role-1').check();
  await dialog.getByRole('button', {name: 'Save profile'}).click();
  await expect(dialog).toBeHidden();
}

test('owner creates a team, a player joins with the invite link, and the team survives the owner deleting their account', async ({browser}) => {
  const fake = await createFakeSupabase();
  const ownerEmail = fake.newEmail(), playerEmail = fake.newEmail();
  await fake.addAccount(ownerEmail);
  await fake.addAccount(playerEmail);
  try {
    // Owner: sign in, first-time profile, create a team.
    const owner = await playerPage(browser, fake);
    await signIn(owner, ownerEmail);
    await finishProfileSetup(owner, 'Captain Ann');
    await owner.getByRole('button', {name: 'Create or join a team'}).click();
    const lobby = owner.locator('#session-dialog');
    await lobby.getByLabel('New team name').fill('Night Shift');
    await lobby.getByRole('button', {name: 'Create team'}).click();
    await expect.poll(async () => (await fake.db.db.query("select count(*)::int as n from public.teams where name = 'Night Shift'")).rows[0].n).toBe(1);
    await expect(lobby.getByRole('button', {name: 'Copy team invite link'})).toBeVisible();
    await lobby.getByRole('button', {name: 'Close'}).first().click();

    // Owner: the Team page offers the invite link.
    await expect(owner.locator('#team-title')).toHaveText('Night Shift');
    const invite = owner.locator('.team-home-invite');
    await expect(invite).toBeVisible();
    await invite.getByRole('button', {name: 'Copy team invite link'}).click();
    const link = await owner.evaluate(() => navigator.clipboard.readText());
    expect(link).toMatch(/\/#invite=[0-9a-f]{64}$/);

    // Player: open the link, sign in, accept, set up a profile, see the team.
    const player = await playerPage(browser, fake);
    await player.goto(link);
    await player.getByRole('button', {name: /sign in/i}).first().click();
    const form = player.locator('#welcome-auth form');
    await form.getByLabel('Email').fill(playerEmail);
    await form.getByLabel('Password').fill('test-password-123');
    await form.getByRole('button', {name: 'Sign in', exact: true}).click();
    await player.getByRole('button', {name: /join|accept/i}).first().click();
    await finishProfileSetup(player, 'Lee');
    await expect(player.locator('#team-title')).toHaveText('Night Shift');
    await expect(player.locator('.team-home-invite')).toHaveCount(0);

    // Owner deletes their account.
    await owner.getByRole('button', {name: 'Edit my profile'}).click();
    const profile = owner.locator('#profile-dialog');
    await profile.locator('summary', {hasText: 'Notes and availability'}).click();
    const remove = profile.getByRole('button', {name: 'Delete my account'});
    await expect(remove).toBeDisabled();
    await profile.locator('input[name="delete-confirm"]').fill('DELETE');
    await remove.click();
    await expect(owner.locator('#notice')).toContainText('account was deleted');
    await expect(owner.locator('#welcome-view')).toBeVisible();

    // The player now owns the team and sees the invite controls after a reload.
    await player.reload();
    await expect(player.locator('#team-title')).toHaveText('Night Shift');
    await expect(player.locator('.team-home-invite')).toBeVisible();

    // The deleted owner can no longer sign in.
    await signIn(owner, ownerEmail);
    await expect(owner.locator('#welcome-auth')).toContainText(/Invalid login/i);

    for (const page of [owner, player]) {
      expect(await cspViolations(page)).toEqual([]);
      expect(page.problems).toEqual([]);
    }
  } finally {
    await fake.close();
  }
});
