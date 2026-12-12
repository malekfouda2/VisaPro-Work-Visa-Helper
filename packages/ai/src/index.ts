export * from './gateway';
export * from './demo';
export * from './safety';
export * from './recorder';
export * from './cassette';
export * from './batch';
export * from './facts';
export * from './tasks/extraction';
export * from './tasks/explanation';
export * from './tasks/questions';
export * from './tasks/evidence';
export * from './tasks/brief';
export * from './tasks/source-change';

import { EXTRACTION_PROMPT_VERSION } from './tasks/extraction';
import { EXPLANATION_PROMPT_VERSION } from './tasks/explanation';
import { PHRASING_PROMPT_VERSION } from './tasks/questions';
import { EVIDENCE_PROMPT_VERSION } from './tasks/evidence';
import { BRIEF_PROMPT_VERSION } from './tasks/brief';
import { SOURCE_CHANGE_PROMPT_VERSION } from './tasks/source-change';
import type { AiTask } from './gateway';

/** Prompt versions are logged with every AI call so behaviour changes are traceable. */
export const PROMPT_VERSIONS: Record<AiTask, string> = {
  intake_extraction: EXTRACTION_PROMPT_VERSION,
  document_extraction: EXTRACTION_PROMPT_VERSION,
  question_phrasing: PHRASING_PROMPT_VERSION,
  result_explanation: EXPLANATION_PROMPT_VERSION,
  evidence_mapping: EVIDENCE_PROMPT_VERSION,
  case_brief: BRIEF_PROMPT_VERSION,
  source_change_summary: SOURCE_CHANGE_PROMPT_VERSION,
};
