// The rail's plain functions (#1528) and its API calls.
import { describe, expect, it, vi } from 'vitest';
import { catalogText } from '@ethicapp/shared/i18n/catalogs.js';
import { TEACHER_SOURCE_CATALOGS } from '../../../i18n/catalogs.js';
import { refusal } from '../../state/__tests__/activityFixtures.js';
import { INSTANCE_CONFIGURATION_TTL_MS, createRailApi } from '../railApi.js';
import {
  aiServicesSummary,
  caseLabel,
  designPhaseOf,
  isSelectedRow,
  phaseChips,
  phaseInstructions,
  phaseLegend
} from '../railData.js';

const DESIGN = {
  schemaVersion: 'ethicapp-design/v2',
  phases: [
    { key: 'a', mode: 'individual' },
    {
      key: 'b',
      mode: 'team',
      anonymous: false,
      chat: false,
      stdntAmount: 4,
      grouping_algorithm: 'preserve',
      prevPhasesResponse: ['a', 'missing'],
      instructions: '  ',
      items: [{ key: 'k2', definition: { min_just_length: 30 } }]
    }
  ]
};

describe('the rail\'s data', () => {
  it('finds a started phase\'s design phase by key, else by number', () => {
    expect(designPhaseOf(DESIGN, { phaseKey: 'b', number: 1 })).toBe(DESIGN.phases[1]);
    expect(designPhaseOf(DESIGN, { phaseKey: 'gone', number: 1 })).toBe(DESIGN.phases[0]);
    expect(designPhaseOf(DESIGN, { number: 3 })).toBeNull();
    expect(designPhaseOf(null, { number: 1 })).toBeNull();
  });

  it('turns a phase\'s features into chips whose texts are in both catalogs', () => {
    const chips = phaseChips(DESIGN, DESIGN.phases[1]);

    expect(chips.map((chip) => chip.id)).toEqual(['mode', 'anonymity', 'group-size', 'grouping', 'previous-phases']);
    expect(chips.find((chip) => chip.id === 'anonymity').key).toBe('dashboard_chip_identified');
    expect(chips.find((chip) => chip.id === 'previous-phases').params).toEqual({ phases: '1' });
    expect(phaseChips(DESIGN, DESIGN.phases[0]).map((chip) => chip.key)).toEqual(['activity_bar_phase_mode_individual']);
    expect(phaseChips(DESIGN, null)).toEqual([]);

    const keys = phaseChips(DESIGN, { ...DESIGN.phases[1], anonymous: true, chat: true, durationMinutes: 5 })
      .flatMap((chip) => [chip.key, chip.labelKey, chip.titleKey])
      .filter(Boolean);
    for (const locale of ['en_US', 'es_CL']) {
      expect(keys.filter((key) => catalogText(TEACHER_SOURCE_CATALOGS[locale], key) === undefined), locale).toEqual([]);
    }
  });

  it('reads the instructions only when there are some', () => {
    expect(phaseInstructions(DESIGN.phases[1])).toBeNull();
    expect(phaseInstructions({ instructions: 'Read', instructionsContentType: 'text/markdown' }))
      .toEqual({ text: 'Read', contentType: 'text/markdown' });
  });

  it('reads no instructions from a phase without them, whatever text it keeps (#1491)', () => {
    expect(phaseInstructions({ instructions: 'Read', hasInstructions: false })).toBeNull();
    expect(phaseInstructions({ instructions: 'Read', hasInstructions: true }))
      .toEqual({ text: 'Read', contentType: null });
  });

  it('gives each item the minimum justification length its design item asks for', () => {
    const items = [
      { number: 1, itemKey: 'k1', justify: true },
      { number: 2, itemKey: 'k2', justify: true },
      { number: 3, itemKey: 'k2', justify: false }
    ];

    expect(phaseLegend(items, DESIGN.phases[1]).map((item) => item.minWords)).toEqual([0, 30, 0]);
    expect(phaseLegend(null, null)).toEqual([]);
  });

  it('summarizes a collapsed "AI services" section', () => {
    expect(aiServicesSummary(2, true)).toEqual({ key: 'dashboard_ai_services_summary_off', params: {} });
    expect(aiServicesSummary(1, false)).toEqual({ key: 'dashboard_ai_services_summary_one', params: { count: 1 } });
    expect(aiServicesSummary(3, false)).toEqual({ key: 'dashboard_ai_services_summary_other', params: { count: 3 } });
    expect(aiServicesSummary(0, false)).toBeNull();
  });

  it('labels a case with its author', () => {
    expect(caseLabel({ title: 'Case', authorFirstname: 'Ana', authorLastname: 'Rojas' })).toBe('Case (Ana Rojas)');
    expect(caseLabel({ title: 'Case' })).toBe('Case');
    expect(caseLabel(null)).toBe('');
  });

  it('selects only a started row', () => {
    expect(isSelectedRow({ started: true, phaseId: 41 }, '41')).toBe(true);
    expect(isSelectedRow({ started: false, phaseId: null }, null)).toBe(false);
    expect(isSelectedRow({ started: true, phaseId: 40 }, 41)).toBe(false);
  });
});

describe('the rail\'s API', () => {
  function fakeClient(answers) {
    const calls = [];
    return {
      calls,
      get: vi.fn(async (url, options) => {
        calls.push([url, options?.query ?? null]);
        const answer = answers[url];
        if (typeof answer === 'function') {
          return answer();
        }
        if (answer === undefined) {
          throw refusal(404);
        }
        return structuredClone(answer);
      })
    };
  }

  it('reads the launch notice, an empty one without services', async () => {
    const client = fakeClient({
      '/activities/10/launch-notice': { servicesNotRunning: [{ id: 'a' }] },
      '/activities/11/launch-notice': {}
    });
    const api = createRailApi(client);

    expect(await api.launchNotice(10)).toEqual([{ id: 'a' }]);
    expect(await api.launchNotice('11')).toEqual([]);
  });

  it('reads the tutor modes, none when the activity is not readable', async () => {
    const client = fakeClient({
      '/activities/10/tutor-modes': { status: 'ok', result: { questions: [{ questionKey: 'q' }] } },
      '/activities/12/tutor-modes': { status: 'ok', result: {} }
    });
    const api = createRailApi(client);

    expect(await api.tutorModes(10)).toEqual([{ questionKey: 'q' }]);
    expect(await api.tutorModes(11)).toEqual([]);
    await expect(api.tutorModes(12)).rejects.toThrow('Unexpected answer');
  });

  it('reads the services listing once per language, and again after a failure', async () => {
    let fail = true;
    const client = fakeClient({
      '/external-services': () => {
        if (fail) {
          fail = false;
          throw refusal(500);
        }
        return { status: 'ok', result: [{ id: 's' }] };
      }
    });
    const api = createRailApi(client);

    await expect(api.externalServices('en_US')).rejects.toMatchObject({ status: 500 });
    expect(await api.externalServices('en_US')).toEqual([{ id: 's' }]);
    expect(await api.externalServices('en_US')).toEqual([{ id: 's' }]);
    expect(client.calls).toEqual([
      ['/external-services', { locale: 'en_US' }],
      ['/external-services', { locale: 'en_US' }]
    ]);
  });

  it('shares an instance configuration for a minute', async () => {
    let time = 0;
    const client = fakeClient({
      '/external-services/s%201/instance-configuration': { status: 'ok', result: { available: true } }
    });
    const api = createRailApi(client, { now: () => time });

    await api.instanceConfiguration('s 1', 'es_CL');
    await api.instanceConfiguration('s 1', 'es_CL');
    expect(client.get).toHaveBeenCalledTimes(1);
    time = INSTANCE_CONFIGURATION_TTL_MS + 1;
    await api.instanceConfiguration('s 1', 'es_CL');
    expect(client.get).toHaveBeenCalledTimes(2);
    await expect(api.instanceConfiguration('other', 'es_CL')).rejects.toMatchObject({ status: 404 });
  });

  it('reads a design\'s case, null without one', async () => {
    const client = fakeClient({
      '/designs/7/case': { status: 'ok', result: { id: 3, title: 'C' } },
      '/designs/8/case': { status: 'ok', result: null }
    });
    const api = createRailApi(client);

    expect(await api.designCase(7)).toEqual({ id: 3, title: 'C' });
    expect(await api.designCase(8)).toBeNull();
  });
});
