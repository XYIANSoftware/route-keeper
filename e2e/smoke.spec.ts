import { CREDENTIALS, USER, expect, test } from './supabase-fixture';

const LAS_VEGAS = { latitude: 36.1699, longitude: -115.1398 };

test('landing page renders', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'RouteKeeper' })).toBeVisible();
  await expect(page).toHaveTitle(/RouteKeeper/);
});

test('pages allow geolocation for this origin only', async ({ request }) => {
  const response = await request.get('/login');
  expect(response.headers()['permissions-policy']).toContain('geolocation=(self)');
});

test('deep link to a dashboard asks a signed-out visitor to sign in', async ({ page }) => {
  await page.goto(`/${USER.username}/dashboard`);
  await expect(page.getByText('Access Denied')).toBeVisible();
});

test('sign in, start a drive with GPS, add a stop, stop the drive', async ({ page, context, supabase }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(LAS_VEGAS);

  await page.goto('/login');
  await page.getByPlaceholder('Enter your email').fill(CREDENTIALS.email);
  await page.getByPlaceholder('Enter your password').fill(CREDENTIALS.password);
  await page.locator('form').getByRole('button', { name: 'Sign In' }).click();

  await page.waitForURL(`**/${USER.username}/dashboard`);
  await expect(page.getByText('No Active Drive')).toBeVisible();

  await page.getByRole('button', { name: 'Start Drive' }).click();
  await expect(page.getByText('Active Drive', { exact: true })).toBeVisible();
  expect(supabase.drives).toHaveLength(1);
  expect(supabase.drives[0]).toMatchObject({
    user_id: USER.id,
    start_latitude: LAS_VEGAS.latitude,
    start_longitude: LAS_VEGAS.longitude,
    end_time: null,
  });

  await page.getByRole('button', { name: 'Add Stop' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add Stop' });
  await dialog.getByRole('button', { name: /add stop/i }).click();
  await expect(dialog).toBeHidden();
  expect(supabase.stops).toHaveLength(1);
  expect(supabase.stops[0]).toMatchObject({
    drive_id: supabase.drives[0].id,
    category: 'gas',
    latitude: LAS_VEGAS.latitude,
    longitude: LAS_VEGAS.longitude,
  });

  await page.getByRole('button', { name: 'Stop Drive' }).click();
  await expect(page.getByText('No Active Drive')).toBeVisible();
  expect(supabase.drives[0].end_time).not.toBeNull();
  expect(supabase.drives[0]).toMatchObject({
    end_latitude: LAS_VEGAS.latitude,
    end_longitude: LAS_VEGAS.longitude,
  });
});

test('wrong password shows an error and stays on the login page', async ({ page }) => {
  const dialogMessage = new Promise<string>(resolve =>
    page.once('dialog', async dialog => {
      resolve(dialog.message());
      await dialog.accept();
    })
  );

  await page.goto('/login');
  await page.getByPlaceholder('Enter your email').fill(CREDENTIALS.email);
  await page.getByPlaceholder('Enter your password').fill('wrong-password');
  await page.locator('form').getByRole('button', { name: 'Sign In' }).click();

  expect(await dialogMessage).toContain('Invalid login credentials');
  await expect(page).toHaveURL(/\/login$/);
});
