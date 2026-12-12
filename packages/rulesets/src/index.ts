import type { Registry } from '@visapath/rules-engine';
import { datasets } from './datasets';
import { advisories, outOfScope } from './registry-extras';
import { factLabels, questions, questionsByFact } from './questions';
import { contentHash } from './hash';
import { E1_PRINCIPAL, E2_EMPLOYEE, E2_PRINCIPAL, E3, H1B, H2A, L1A, L1B, O1A, TN } from './classifications/temporary';
import { F1_OPT, F1_STEM_OPT, H4_EAD, IER_PAROLE, J1_TRAINEE_CLS } from './classifications/training';
import { EB1A, EB1C, EB2_CLS, EB2_NIW, EB3_OTHER, EB3_PROFESSIONAL, EB3_SKILLED, EB5_CLS } from './classifications/immigrant';
import { E1_EMPLOYEE, E_SPOUSE_WORK, EB1B, H1B1, L2_SPOUSE_WORK } from './classifications/phase2';

export const RULESET_VERSION = '1.1.0';

const classifications = [
  H1B, H1B1, L1A, L1B, O1A, TN, E1_PRINCIPAL, E1_EMPLOYEE, E2_PRINCIPAL, E2_EMPLOYEE, E3, H2A,
  J1_TRAINEE_CLS, F1_OPT, F1_STEM_OPT, IER_PAROLE,
  H4_EAD, L2_SPOUSE_WORK, E_SPOUSE_WORK,
  EB1A, EB1B, EB1C, EB2_CLS, EB2_NIW, EB3_PROFESSIONAL, EB3_SKILLED, EB3_OTHER, EB5_CLS,
];

export const RULESET_HASH = contentHash({ version: RULESET_VERSION, classifications, outOfScope, datasets, advisories });

export const registry: Registry = {
  version: RULESET_VERSION,
  hash: RULESET_HASH,
  classifications,
  outOfScope,
  datasets,
  advisories,
  factLabels,
};

export { datasets, outOfScope, advisories, factLabels, questions, questionsByFact };
export * from './datasets/treaty-import';
export { contentHash, stableStringify } from './hash';
export * from './suite';
export * from './validate';
export * from './diff';
