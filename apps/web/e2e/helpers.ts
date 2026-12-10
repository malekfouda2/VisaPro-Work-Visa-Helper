import AxeBuilder from '@axe-core/playwright';
import { messagesFor, type Locale } from '@visapath/i18n';
import { expect, type Page, type TestInfo } from '@playwright/test';

export const msg = (l: Locale) => messagesFor(l);

/** WCAG 2.2 A/AA rules from axe. Any violation fails the test with a readable list. */
export async function expectAccessible(page: Page) {
  const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = res.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`);
  expect(summary, 'axe violations').toEqual([]);
}

/** No sideways scrolling at this viewport. */
export async function expectNoOverflow(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(scroll, 'page scrolls horizontally').toBeLessThanOrEqual(client + 1);
}

export async function shot(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: `test-results/shots/${info.project.name}-${name}.png`, fullPage: true });
}

/** Landing → consent → intake, choosing the given goal. */
export async function startScreening(page: Page, locale: Locale, goal: keyof ReturnType<typeof msg>['landing']['goals']) {
  const m = msg(locale);
  await page.goto(`/${locale}`);
  await page.getByText(m.landing.goals[goal].label, { exact: true }).click();
  await page.getByRole('button', { name: m.landing.start }).click();
  await expect(page.getByRole('heading', { level: 1, name: m.consent.title })).toBeVisible();
  await page.getByLabel(m.consent.data.label).check();
  await page.getByRole('button', { name: m.consent.submit }).click();
  await expect(page.getByRole('heading', { level: 1, name: m.intake.title })).toBeVisible();
}

/**
 * Works through the first few planner questions: "Yes" for yes/no questions, "I don't know" for anything else.
 * Returns how many were answered with Yes.
 */
export async function answerSome(page: Page, locale: Locale, rounds = 4) {
  const m = msg(locale);
  let answered = 0;
  for (let i = 0; i < rounds; i++) {
    const yes = page.getByRole('button', { name: m.common.yes, exact: true });
    const dontKnow = page.getByRole('button', { name: m.common.dontKnow, exact: true });
    await expect(dontKnow.or(page.getByText(m.intake.done))).toBeVisible();
    if (!(await dontKnow.isVisible())) break;
    const before = await page.getByRole('heading', { level: 2 }).first().textContent();
    if (await yes.isVisible()) {
      await yes.click();
      answered++;
      await expect(page.getByRole('region', { name: m.intake.facts.title }).getByRole('term').first()).toBeVisible();
    } else {
      await dontKnow.click();
    }
    await expect(page.getByRole('heading', { level: 2 }).first()).not.toHaveText(before ?? '');
  }
  return answered;
}

/** Opens the first requirements checklist, expanding a compact card first if needed. */
export async function openFirstChecklist(page: Page, m: ReturnType<typeof msg>) {
  const visible = page.getByText(m.results.criteria.show, { exact: true }).filter({ visible: true });
  if ((await visible.count()) === 0) await page.getByText(m.results.details, { exact: true }).filter({ visible: true }).first().click();
  await page.getByText(m.results.criteria.show, { exact: true }).filter({ visible: true }).first().click();
}
