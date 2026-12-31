// @vitest-environment node
// The plain parts of the analysis tabs (#1605): the tab keys and keyboard
// moves, the drafts of the editable views, and the refusals handed to the
// analysis helpers.
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../../api/apiError.js';
import { httpRejectionOf } from '../caseAnalysisRefusals.js';
import {
  CASE_TAB_MATERIAL,
  CASE_TAB_RIGHTS,
  CASE_TAB_TEXT,
  caseTabForKey,
  caseTabIdPart,
  currentCaseTab,
  isFixedCaseTab
} from '../caseTabs.js';
import {
  createInventoryDraft,
  createLocalKeys,
  inventoryDraftDocument,
  inventoryDraftMissesStatements,
  topicListingDraftMissesTexts,
  trimmedTopicListingDraft
} from '../views/analysisDrafts.js';

const KEYS = [CASE_TAB_TEXT, CASE_TAB_MATERIAL, 'case-analyst-evaluation', CASE_TAB_RIGHTS];

describe('case tabs', () => {
  it('tells the fixed tabs from the analyses', () => {
    expect([CASE_TAB_TEXT, CASE_TAB_MATERIAL, CASE_TAB_RIGHTS].every(isFixedCaseTab)).toBe(true);
    expect(isFixedCaseTab('case-analyst-evaluation')).toBe(false);
    expect(isFixedCaseTab(null)).toBe(false);
  });

  it('shows the requested tab when it exists, else the first', () => {
    expect(currentCaseTab(KEYS, 'case-analyst-evaluation')).toBe('case-analyst-evaluation');
    expect(currentCaseTab(KEYS, 'removed-service')).toBe(CASE_TAB_TEXT);
    expect(currentCaseTab(KEYS, undefined)).toBe(CASE_TAB_TEXT);
    expect(currentCaseTab([], 'x')).toBeNull();
  });

  it('moves with the arrows, wrapping around, and to either end with Home and End', () => {
    expect(caseTabForKey(KEYS, CASE_TAB_TEXT, 'ArrowRight')).toBe(CASE_TAB_MATERIAL);
    expect(caseTabForKey(KEYS, CASE_TAB_RIGHTS, 'ArrowRight')).toBe(CASE_TAB_TEXT);
    expect(caseTabForKey(KEYS, CASE_TAB_TEXT, 'ArrowLeft')).toBe(CASE_TAB_RIGHTS);
    expect(caseTabForKey(KEYS, CASE_TAB_MATERIAL, 'Home')).toBe(CASE_TAB_TEXT);
    expect(caseTabForKey(KEYS, CASE_TAB_MATERIAL, 'End')).toBe(CASE_TAB_RIGHTS);
    expect(caseTabForKey(KEYS, CASE_TAB_MATERIAL, 'Enter')).toBeNull();
    expect(caseTabForKey([], CASE_TAB_TEXT, 'Home')).toBeNull();
  });

  it('names the tabs\' elements', () => {
    expect(caseTabIdPart(CASE_TAB_TEXT)).toBe('text');
    expect(caseTabIdPart('case-analyst-evaluation')).toBe('analysis-case-analyst-evaluation');
    expect(caseTabIdPart('odd id/1')).toBe('analysis-odd_id_1');
  });
});

describe('analysis drafts', () => {
  it('copies an inventory with local keys, and stores it trimmed without them', () => {
    const document = {
      schemaVersion: 'evidence-inventory/v1',
      facts: [{ id: 'EV1', group: ' Setting ', label: 'Ward', statement: ' In a ward. ', sourceQuoteFound: true }],
      exclusions: [{ id: 'EX1', label: 'Salary', statement: 'Pay.', reason: ' Absent ' }]
    };
    const draft = createInventoryDraft(document, createLocalKeys('k'));

    expect(draft.facts[0].localKey).toBe('k-1');
    expect(draft.exclusions[0].localKey).toBe('k-2');
    draft.facts[0].label = 'Changed';
    expect(document.facts[0].label).toBe('Ward');
    expect(inventoryDraftDocument(draft)).toEqual({
      schemaVersion: 'evidence-inventory/v1',
      facts: [{ id: 'EV1', group: 'Setting', label: 'Changed', statement: 'In a ward.', sourceQuoteFound: true }],
      exclusions: [{ id: 'EX1', label: 'Salary', statement: 'Pay.', reason: 'Absent' }]
    });
  });

  it('refuses blank statements, topics and descriptions', () => {
    expect(inventoryDraftMissesStatements({ facts: [{ statement: 'A' }], exclusions: [{ statement: ' ' }] })).toBe(true);
    expect(inventoryDraftMissesStatements({ facts: [{ statement: 'A' }], exclusions: [] })).toBe(false);
    expect(topicListingDraftMissesTexts({ topics: [{ topic: 'A', description: '' }] })).toBe(true);
    expect(topicListingDraftMissesTexts({ topics: [{ topic: 'A', description: 'B' }] })).toBe(false);
    expect(trimmedTopicListingDraft({ language: 'es', topics: [{ key: 'k', topic: ' A ', description: ' B ' }] }))
      .toEqual({ language: 'es', topics: [{ key: 'k', topic: 'A', description: 'B' }] });
  });
});

describe('refusals for the analysis helpers', () => {
  it('hands an ApiError over as { status, data }, and anything else as it is', () => {
    const error = new ApiError({ kind: 'application', status: 400, code: 'X', body: { status: 'err', details: ['d'] } });
    expect(httpRejectionOf(error)).toEqual({ status: 400, data: { status: 'err', details: ['d'], code: 'X' } });
    const plain = new Error('offline');
    expect(httpRejectionOf(plain)).toBe(plain);
  });
});
