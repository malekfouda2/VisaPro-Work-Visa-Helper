import type { Registry } from '@visapath/rules-engine';
import { datasets } from './datasets';
import { advisories, factLabels, outOfScope } from './registry-extras';
import { E1_PRINCIPAL, E2_EMPLOYEE, E2_PRINCIPAL, E3, H1B, H2A, L1A, L1B, O1A, TN } from './classifications/temporary';
import { F1_OPT, F1_STEM_OPT, H4_EAD, IER_PAROLE, J1_TRAINEE_CLS } from './classifications/training';
import { EB1A, EB1C, EB2_CLS, EB2_NIW, EB3_OTHER, EB3_PROFESSIONAL, EB3_SKILLED, EB5_CLS } from './classifications/immigrant';

export const RULESET_VERSION = '1.0.0';

export const registry: Registry = {
  version: RULESET_VERSION,
  classifications: [
    H1B, L1A, L1B, O1A, TN, E1_PRINCIPAL, E2_PRINCIPAL, E2_EMPLOYEE, E3, H2A,
    J1_TRAINEE_CLS, F1_OPT, F1_STEM_OPT, H4_EAD, IER_PAROLE,
    EB1A, EB1C, EB2_CLS, EB2_NIW, EB3_PROFESSIONAL, EB3_SKILLED, EB3_OTHER, EB5_CLS,
  ],
  outOfScope,
  datasets,
  advisories,
  factLabels,
};

export { datasets, outOfScope, advisories, factLabels };
