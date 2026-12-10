import type { Dataset } from '@visapath/schema';

/**
 * Snapshot datasets from KB v1.0.0 (reference date 2026-12-10).
 * Production: replaced by the source-monitor pipeline with human-approved updates (KB §6, §9).
 */

const SNAPSHOT = '2026-12-10';

/**
 * PARTIAL treaty table — only the rows given in KB §2. An unlisted country is `unknown` and routes to
 * verification against the official DOS table; it is never rejected (KB §2, T22).
 * `null` = conditional treaty rules (e.g. United Kingdom) → verification/review.
 */
export const treatyCountries: Dataset = {
  id: 'treaty_countries',
  version: '2026-12-10.partial',
  description: 'E-1/E-2 treaty nationality (partial; verify against DOS table incl. footnotes and effective dates)',
  sourceUrls: ['https://travel.state.gov/content/travel/en/us-visas/visa-information-resources/fees/treaty.html'],
  publishedAt: null,
  effectiveFrom: null,
  retrievedAt: SNAPSHOT,
  lastVerifiedAt: SNAPSHOT,
  ttlDays: 30,
  entries: {
    EG: { e1: false, e2: true },
    AU: { e1: true, e2: true },
    JP: { e1: true, e2: true },
    DE: { e1: true, e2: true },
    CA: { e1: true, e2: true },
    MX: { e1: true, e2: true },
    IN: { e1: false, e2: false },
    GB: { e1: null, e2: null },
  },
};

export const eb5Thresholds: Dataset = {
  id: 'eb5_thresholds',
  version: '2022-03-15',
  description: 'EB-5 minimum investment amounts (USD)',
  sourceUrls: ['https://www.uscis.gov/policy-manual/volume-6-part-g-chapter-2'],
  publishedAt: null,
  effectiveFrom: '2022-03-15',
  retrievedAt: SNAPSHOT,
  lastVerifiedAt: SNAPSHOT,
  ttlDays: 30,
  periods: [
    {
      from: '2022-03-15',
      until: '2026-12-31',
      values: { standard: 1_050_000, reduced: 800_000 },
      note: 'Statutory adjustment scheduled 2027-01-01; amounts after that date must be verified (T15).',
    },
  ],
};

export const ierThresholds: Dataset = {
  id: 'ier_thresholds',
  version: '2024-10-01',
  description: 'International Entrepreneur Parole initial funding thresholds (USD); triennial adjustment',
  sourceUrls: ['https://www.uscis.gov/working-in-the-united-states/international-entrepreneur-parole'],
  publishedAt: null,
  effectiveFrom: '2024-10-01',
  retrievedAt: SNAPSHOT,
  lastVerifiedAt: SNAPSHOT,
  ttlDays: 90,
  periods: [{ from: '2024-10-01', until: '2027-09-30', values: { investment: 311_071, grants: 124_429 } }],
};

export const datasets: Dataset[] = [treatyCountries, eb5Thresholds, ierThresholds];
