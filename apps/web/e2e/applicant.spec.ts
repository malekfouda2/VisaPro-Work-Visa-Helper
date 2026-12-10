import { expect, test } from '@playwright/test';
import { answerSome, expectAccessible, expectNoOverflow, msg, openFirstChecklist, shot, startScreening } from './helpers';

test.describe('applicant journey (English)', () => {
  test('goal → consent → questions → results → attorney → export → delete', async ({ page }, info) => {
    const m = msg('en');

    await page.goto('/en');
    await expect(page.getByRole('heading', { level: 1, name: m.landing.title })).toBeVisible();
    await shot(page, info, '1-landing');

    // Submitting without a goal explains what to do instead of failing silently.
    await page.getByRole('button', { name: m.landing.start }).click();
    await expect(page.getByRole('alert').filter({ hasText: m.landing.pickOne })).toBeVisible();

    await startScreening(page, 'en', 'employer');
    await shot(page, info, '2-intake');
    const answered = await answerSome(page, 'en');
    await shot(page, info, '3-intake-answered');
    if (answered > 0) await expect(page.getByRole('button', { name: new RegExp(`^${m.common.change}`) }).first()).toBeVisible();
    await expectNoOverflow(page);

    // AI modes are off without consent and say so, with a way to turn them on.
    await page.getByRole('button', { name: m.intake.modes.chat }).click();
    await expect(page.getByText(m.intake.aiOff)).toBeVisible();
    await page.getByRole('button', { name: m.intake.modes.form }).click();

    await page.getByRole('button', { name: m.intake.seeResults }).click();
    await expect(page.getByRole('heading', { level: 1, name: m.results.title })).toBeVisible();
    await expect(page.locator('.stamp').first()).toBeVisible();
    await expect(page.getByText(m.disclaimer.long).first()).toBeVisible();
    await openFirstChecklist(page, m);
    await expect(page.locator('details[open] li').first()).toBeVisible();
    await expectNoOverflow(page);
    await shot(page, info, '4-results');

    await page.getByRole('link', { name: m.results.attorney }).click();
    await expect(page.getByRole('heading', { level: 1, name: m.attorney.title })).toBeVisible();
    await page.getByRole('button', { name: m.attorney.submit }).click();
    await expect(page.getByRole('alert').filter({ hasText: m.consent.required })).toBeVisible();
    await page.getByLabel(m.attorney.consent).check();
    await shot(page, info, '5-attorney');
    await page.getByRole('button', { name: m.attorney.submit }).click();
    await expect(page.getByText(m.attorney.sent)).toBeVisible();

    await page.getByRole('link', { name: m.nav.yourData }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: m.data.title })).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: m.data.export }).click()]);
    expect(download.suggestedFilename()).toMatch(/^visapath-data-\d{4}-\d{2}-\d{2}\.json$/);

    const del = page.getByRole('button', { name: m.data.delete });
    await expect(del).toBeDisabled();
    await page.getByLabel(m.data.deleteConfirm.replace('{word}', m.data.deleteWord)).fill(m.data.deleteWord);
    await shot(page, info, '6-data');
    await del.click();
    await expect(page.getByText(m.data.deleted)).toBeVisible();

    // The session is gone: intake now asks to start again.
    await page.goto('/en/intake');
    await expect(page.getByText(m.errors.session)).toBeVisible();
  });
});

test.describe('Arabic, right-to-left', () => {
  test('renders RTL and completes a screening', async ({ page }, info) => {
    const m = msg('ar');
    await page.goto('/ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expectNoOverflow(page);
    await shot(page, info, 'ar-1-landing');

    await startScreening(page, 'ar', 'business');
    await answerSome(page, 'ar', 3);
    await expectNoOverflow(page);
    await shot(page, info, 'ar-2-intake');

    await page.getByRole('button', { name: m.intake.seeResults }).click();
    await expect(page.getByRole('heading', { level: 1, name: m.results.title })).toBeVisible();
    await expect(page.locator('.stamp').first()).toBeVisible();
    await expectNoOverflow(page);
    await shot(page, info, 'ar-3-results');
  });

  test('language picker keeps the page', async ({ page }) => {
    await page.goto('/en/data');
    await page.getByLabel(msg('en').nav.language).selectOption('ar');
    await expect(page).toHaveURL(/\/ar\/data$/);
    await expect(page.getByRole('heading', { level: 1, name: msg('ar').data.title })).toBeVisible();
  });
});

test.describe('accessibility (axe, WCAG 2.2 AA)', () => {
  test('landing, consent, intake and results have no violations', async ({ page }) => {
    // Reduced motion: stamps render at rest, so contrast is measured on the final state (and that path is covered).
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const m = msg('en');
    await page.goto('/en');
    await expectAccessible(page);
    await page.getByText(m.landing.goals.unsure.label, { exact: true }).click();
    await page.getByRole('button', { name: m.landing.start }).click();
    await expect(page.getByRole('heading', { level: 1, name: m.consent.title })).toBeVisible();
    await expectAccessible(page);
    await page.getByLabel(m.consent.data.label).check();
    await page.getByRole('button', { name: m.consent.submit }).click();
    await expect(page.getByRole('heading', { level: 1, name: m.intake.title })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('button', { name: m.intake.seeResults }).click();
    await expect(page.locator('.stamp').first()).toBeVisible();
    await openFirstChecklist(page, m);
    await expectAccessible(page);
  });

  test('keyboard: skip link reaches main content', async ({ page, browserName }) => {
    test.skip(test.info().project.name === 'mobile', 'keyboard test runs on desktop');
    void browserName;
    await page.goto('/en');
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: msg('en').nav.skip });
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#main$/);
  });
});

test.describe('security headers and routing', () => {
  test('pages carry a nonce CSP and anti-framing headers', async ({ request }) => {
    const res = await request.get('/en');
    const csp = res.headers()['content-security-policy'] ?? '';
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-eval');
    expect(res.headers()['x-frame-options']).toBe('DENY');
    expect(res.headers()['x-content-type-options']).toBe('nosniff');
    expect(res.headers()['x-powered-by']).toBeUndefined();
  });

  test('bare URLs redirect to the browser language', async ({ request }) => {
    const res = await request.get('/', { headers: { 'accept-language': 'ar-EG,ar;q=0.9,en;q=0.5' }, maxRedirects: 0 });
    expect(res.status()).toBe(307);
    expect(res.headers().location).toMatch(/\/ar$/);
  });

  test('API calls without a session are refused', async ({ request }) => {
    const res = await request.get('/api/v1/profile');
    expect(res.status()).toBe(401);
  });
});
