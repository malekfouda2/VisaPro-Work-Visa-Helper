import type { AchievementType, ApplicantProfile, Employment } from '@visapath/schema';
import { addYears, clipInterval, longestContinuousMonths, totalMonths, type Interval } from './dates';
import { and3, or3, type Tri } from './tri';

/**
 * Deterministic derived facts. Rules reference them as `derived.<key>`.
 *
 * Month counts that depend on uncertain inputs use "threshold-safe" semantics:
 *  - if months that are definitely qualifying already reach the threshold → that number;
 *  - if even every possibly-qualifying month stays below the threshold → that (upper bound) number;
 *  - otherwise → null (unknown). This keeps `>= threshold` comparisons sound under three-valued logic.
 */
export type Derived = Record<string, number | boolean | null>;

/** Which profile inputs feed each derived fact — used to report what to ask when the value is unknown. */
export const DERIVED_INPUTS: Record<string, string[]> = {
  bilateralTradeRatio: ['company.bilateralTradeVolume', 'company.totalTradeVolume'],
  hasBachelorOrHigher: ['education'],
  hasAdvancedDegree: ['education'],
  hasForeignPostsecondary: ['education'],
  hasUSStemDegree: ['education'],
  postBachelorProgressiveMonths60: ['education', 'employment'],
  experienceMonths24: ['employment'],
  experienceMonths36: ['employment'],
  outsideUSRelatedMonths12: ['employment'],
  outsideUSRelatedMonths60: ['employment'],
  l1ContinuousMonths: ['employment', 'intendedFilingDate'],
  eb1cContinuousMonths: ['employment', 'intendedFilingDate'],
  l1PriorManagerialExecutive: ['employment'],
  o1aCriteriaCount: ['achievements'],
  eb1aCriteriaCount: ['achievements'],
  eb2ExceptionalCount: ['achievements'],
  eb1bCriteriaCount: ['achievements'],
  hasMajorAward: ['achievements'],
  startupAgeMonths: ['startup.formationDate'],
  isVisitorStatus: ['currentUSStatus'],
};

const BACHELOR_PLUS = new Set(['bachelor', 'master', 'doctorate', 'professional_doctorate']);
const ADVANCED = new Set(['master', 'doctorate', 'professional_doctorate']);
const POSTSECONDARY = new Set(['vocational_certificate', 'associate', 'bachelor', 'master', 'doctorate', 'professional_doctorate']);

const O1A_TYPES: AchievementType[] = [
  'award', 'membership', 'published_material', 'judging', 'original_contribution',
  'scholarly_authorship', 'critical_role', 'high_salary',
];
const EB1A_TYPES: AchievementType[] = [...O1A_TYPES, 'exhibition', 'commercial_success_performing_arts'];
// EB-1B: major prizes, memberships, published material, judging, original research, scholarly authorship
const EB1B_TYPES: AchievementType[] = [
  'award', 'membership', 'published_material', 'judging', 'original_contribution', 'scholarly_authorship',
];
const EB2_EXCEPTIONAL_TYPES: AchievementType[] = [
  'academic_credential', 'ten_years_experience_letters', 'license_or_certification',
  'remuneration_exceptional', 'professional_membership', 'peer_recognition',
];
const VISITOR_STATUSES = new Set(['B-1', 'B-2', 'B-1/B-2', 'ESTA', 'VWP', 'WB', 'WT']);

interface Period {
  interval: Interval;
  qualifies: Tri;
}

function thresholdSafe(periods: Period[], threshold: number, mode: 'total' | 'continuous'): number | null {
  const measure = mode === 'total' ? totalMonths : longestContinuousMonths;
  const sure = measure(periods.filter((p) => p.qualifies === true).map((p) => p.interval));
  if (sure >= threshold) return round2(sure);
  const possible = measure(periods.filter((p) => p.qualifies !== false).map((p) => p.interval));
  if (possible < threshold) return round2(possible);
  return null;
}

function round2(n: number): number {
  return Math.floor(n * 100) / 100; // never round up toward a threshold
}

function fullTime(e: Employment): Tri {
  if (e.hoursPerWeek === null) return null;
  return e.hoursPerWeek >= 35 ? true : null; // part-time is not auto-rejected; needs review
}

function interval(e: Employment, asOf: string): Interval {
  return { start: e.startedOn, end: e.endedOn ?? asOf };
}

function countDistinct(profile: ApplicantProfile, types: AchievementType[]): number | null {
  if (profile.achievements === null) return null;
  return new Set(profile.achievements.map((a) => a.type).filter((t) => types.includes(t))).size;
}

export function derive(profile: ApplicantProfile, asOf: string): Derived {
  const d: Derived = {};
  const c = profile.company;

  d.bilateralTradeRatio =
    c && c.bilateralTradeVolume !== null && c.totalTradeVolume !== null && c.totalTradeVolume > 0
      ? c.bilateralTradeVolume / c.totalTradeVolume
      : null;

  const edu = profile.education;
  const level = (e: NonNullable<typeof edu>[number]) => e.equivalentUSLevel ?? e.level;
  d.hasBachelorOrHigher = edu === null ? null : edu.some((e) => BACHELOR_PLUS.has(level(e)));
  d.hasAdvancedDegree = edu === null ? null : edu.some((e) => ADVANCED.has(level(e)));
  d.hasForeignPostsecondary = edu === null ? null : edu.some((e) => e.country !== 'US' && POSTSECONDARY.has(e.level));
  if (edu === null) d.hasUSStemDegree = null;
  else {
    const us = edu.filter((e) => e.country === 'US' && BACHELOR_PLUS.has(e.level));
    d.hasUSStemDegree = us.some((e) => e.stem === true) ? true : us.some((e) => e.stem === null) ? null : false;
  }

  const emp = profile.employment;
  if (emp === null) {
    for (const k of [
      'postBachelorProgressiveMonths60', 'experienceMonths24', 'experienceMonths36', 'outsideUSRelatedMonths12', 'outsideUSRelatedMonths60',
      'l1ContinuousMonths', 'eb1cContinuousMonths', 'l1PriorManagerialExecutive',
    ]) d[k] = null;
  } else {
    // EB-2: five years progressive post-baccalaureate experience (KB §4 EB-2; T08)
    const bachelorDates = (edu ?? [])
      .filter((e) => BACHELOR_PLUS.has(level(e)) && e.awardedOn)
      .map((e) => e.awardedOn as string)
      .sort();
    const firstBachelor = bachelorDates[0];
    if (!firstBachelor) {
      d.postBachelorProgressiveMonths60 = d.hasBachelorOrHigher === false ? 0 : null;
    } else {
      const periods: Period[] = emp.flatMap((e) => {
        const clipped = clipInterval(interval(e, asOf), firstBachelor, asOf);
        return clipped
          ? [{ interval: clipped, qualifies: and3([e.progressiveResponsibility, e.relatedToTargetOccupation, fullTime(e)]) }]
          : [];
      });
      d.postBachelorProgressiveMonths60 = thresholdSafe(periods, 60, 'total');
    }

    const relatedPeriods = emp.map((e) => ({ interval: interval(e, asOf), qualifies: and3([e.relatedToTargetOccupation, fullTime(e)]) }));
    d.experienceMonths24 = thresholdSafe(relatedPeriods, 24, 'total');
    d.experienceMonths36 = thresholdSafe(relatedPeriods, 36, 'total');

    const outside = emp.filter((e) => e.country !== 'US');
    const outsidePeriods = outside.map((e) => ({ interval: interval(e, asOf), qualifies: e.relatedToTargetOccupation }));
    d.outsideUSRelatedMonths12 = thresholdSafe(outsidePeriods, 12, 'total');
    d.outsideUSRelatedMonths60 = thresholdSafe(outsidePeriods, 60, 'total');

    // L-1 / EB-1C: one continuous year of qualifying full-time employment abroad within the preceding three years.
    const windowStart = addYears(asOf, -3);
    const qualifyingAbroad = (extra: (e: Employment) => Tri): Period[] =>
      outside.flatMap((e) => {
        const clipped = clipInterval(interval(e, asOf), windowStart, asOf);
        return clipped ? [{ interval: clipped, qualifies: and3([e.relatedToUSEmployer, fullTime(e), extra(e)]) }] : [];
      });
    d.l1ContinuousMonths = thresholdSafe(qualifyingAbroad(() => true), 12, 'continuous');
    const mgrExec = (e: Employment): Tri =>
      e.capacity === null ? null : e.capacity === 'executive' || e.capacity === 'managerial';
    d.eb1cContinuousMonths = thresholdSafe(qualifyingAbroad(mgrExec), 12, 'continuous');
    d.l1PriorManagerialExecutive = or3(outside.filter((e) => e.relatedToUSEmployer !== false).map(mgrExec));
  }

  d.o1aCriteriaCount = countDistinct(profile, O1A_TYPES);
  d.eb1aCriteriaCount = countDistinct(profile, EB1A_TYPES);
  d.eb2ExceptionalCount = countDistinct(profile, EB2_EXCEPTIONAL_TYPES);
  d.eb1bCriteriaCount = countDistinct(profile, EB1B_TYPES);
  d.hasMajorAward = profile.achievements === null ? null : profile.achievements.some((a) => a.type === 'major_international_award');

  const formed = profile.startup?.formationDate ?? null;
  d.startupAgeMonths = formed ? round2(totalMonths([{ start: formed, end: asOf }])) : null;

  d.isVisitorStatus = profile.currentUSStatus === null ? null : VISITOR_STATUSES.has(profile.currentUSStatus.toUpperCase());

  return d;
}
