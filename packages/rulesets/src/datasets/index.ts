import { Dataset as DatasetSchema, type Dataset } from '@visapath/schema';
import treatyJson from './treaty_countries.data.json';

/**
 * Snapshot datasets from KB v1.0.0 (reference date 2026-12-10).
 * Production: replaced by the source-monitor pipeline with human-approved updates (KB §6, §9).
 */

const SNAPSHOT = '2026-12-10';

/**
 * Treaty table lives in treaty_countries.data.json, written by `pnpm --filter @visapath/rulesets import:treaty`.
 * Unlisted country → unknown + verification, never rejection (KB §2, T22). null = conditional rules.
 */
export const treatyCountries: Dataset = DatasetSchema.parse(treatyJson);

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
