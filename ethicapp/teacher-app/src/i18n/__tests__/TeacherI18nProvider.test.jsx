import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useI18n } from '@ethicapp/shared/i18n/i18nContext.js';
import TeacherI18nProvider from '../TeacherI18nProvider.jsx';
import { buildTeacherCatalogs, TEACHER_SOURCE_CATALOGS } from '../catalogs.js';
import { useTranslation } from '../useTranslation.js';

const neverAnswers = () => new Promise(() => {});

function deferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

// Shows the locale and some translations, and hands the hook's value to the
// test through `apiRef`.
function Probe({ apiRef, translate = [] }) {
  const i18n = useTranslation();

  useEffect(() => {
    apiRef.current = i18n;
  });

  return (
    <ul>
      <li data-testid="locale">{i18n.locale}</li>
      <li data-testid="settled">{String(i18n.localeSettled)}</li>
      {translate.map(([key, params]) => <li key={key}>{i18n.t(key, params)}</li>)}
    </ul>
  );
}

/** Renders a Probe under a provider; returns the ref that holds the hook's value. */
function renderProbe(providerProps, translate) {
  const apiRef = { current: null };
  render(
    <TeacherI18nProvider loadProfileLocale={neverAnswers} {...providerProps}>
      <Probe apiRef={apiRef} translate={translate} />
    </TeacherI18nProvider>
  );
  return apiRef;
}

function SharedComponentProbe() {
  const { t } = useI18n();
  return <span>{t('sessionDetail.videoPlay', { title: 'Trolley' })}</span>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TeacherI18nProvider', () => {
  it.each([
    ['en_US', "Teacher's Workbench"],
    ['es_CL', 'Taller del Docente']
  ])('translates in %s from the teacher catalogs', (locale, title) => {
    renderProbe({ initialLocale: () => locale }, [['teacher_workbench']]);

    expect(screen.getByText(title)).toBeInTheDocument();
    expect(title).toBe(TEACHER_SOURCE_CATALOGS[locale].teacher_workbench);
  });

  it.each([['es-AR', 'es_CL'], ['es', 'es_CL'], ['fr-FR', 'en_US'], ['', 'en_US']])(
    'starts from the browser preference %j under the canonical rule (%s)',
    (browserLocale, expected) => {
      renderProbe({ initialLocale: () => browserLocale });

      expect(screen.getByTestId('locale')).toHaveTextContent(expected);
      expect(document.documentElement.lang).toBe(expected.replace('_', '-'));
    }
  );

  it('switches to the profile\'s preferred_locale once it loads', async () => {
    renderProbe({ loadProfileLocale: async () => 'es_CL', initialLocale: () => 'en_US' });

    await waitFor(() => expect(screen.getByTestId('locale')).toHaveTextContent('es_CL'));
  });

  it('says the locale is settled once the profile answers (#1654)', async () => {
    const profile = deferred();
    renderProbe({ loadProfileLocale: () => profile.promise, initialLocale: () => 'en_US' });

    expect(screen.getByTestId('settled')).toHaveTextContent('false');
    await act(async () => {
      profile.resolve('es_CL');
      await profile.promise;
    });
    expect(screen.getByTestId('locale')).toHaveTextContent('es_CL');
    expect(screen.getByTestId('settled')).toHaveTextContent('true');
  });

  it('says the locale is settled when the profile fails or a locale is chosen', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderProbe({ loadProfileLocale: async () => { throw new Error('offline'); }, initialLocale: () => 'es_CL' });
    await waitFor(() => expect(screen.getByTestId('settled')).toHaveTextContent('true'));
    cleanup();

    const api = renderProbe({ initialLocale: () => 'en_US' });
    expect(screen.getByTestId('settled')).toHaveTextContent('false');
    await act(async () => {
      await api.current.setLocale('es_CL');
    });
    expect(screen.getByTestId('settled')).toHaveTextContent('true');
  });

  it.each([[null], ['']])('keeps the browser preference when the profile has no locale (%j)', async (preferred) => {
    const loadProfileLocale = vi.fn(async () => preferred);
    renderProbe({ loadProfileLocale, initialLocale: () => 'es_CL' });

    await waitFor(() => expect(loadProfileLocale).toHaveBeenCalled());
    expect(screen.getByTestId('locale')).toHaveTextContent('es_CL');
  });

  it('keeps the browser preference when the profile cannot be read', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const loadProfileLocale = async () => {
      throw new Error('offline');
    };
    renderProbe({ loadProfileLocale, initialLocale: () => 'es_CL' });

    await waitFor(() => expect(consoleError).toHaveBeenCalled());
    expect(screen.getByTestId('locale')).toHaveTextContent('es_CL');
  });

  it('persists a chosen locale before switching to it', async () => {
    const persistence = deferred();
    const persistLocale = vi.fn(() => persistence.promise);
    const api = renderProbe({ persistLocale, initialLocale: () => 'en_US' });

    let switched;
    act(() => {
      switched = api.current.setLocale('es-CL');
    });
    expect(persistLocale).toHaveBeenCalledWith('es_CL');
    expect(screen.getByTestId('locale')).toHaveTextContent('en_US');

    await act(async () => {
      persistence.resolve();
      await expect(switched).resolves.toBe('es_CL');
    });
    expect(screen.getByTestId('locale')).toHaveTextContent('es_CL');
  });

  it('keeps the locale when persisting fails, and rejects', async () => {
    const persistLocale = vi.fn(async () => {
      throw new Error('captcha_error');
    });
    const api = renderProbe({ persistLocale, initialLocale: () => 'en_US' });

    await act(async () => {
      await expect(api.current.setLocale('es_CL')).rejects.toThrow('captcha_error');
    });
    expect(screen.getByTestId('locale')).toHaveTextContent('en_US');
  });

  it('switches without persisting when no persistence is given, and refuses an empty locale', async () => {
    const api = renderProbe({ initialLocale: () => 'en_US' });

    await act(async () => {
      await expect(api.current.setLocale('es')).resolves.toBe('es_CL');
    });
    expect(screen.getByTestId('locale')).toHaveTextContent('es_CL');
    await expect(api.current.setLocale('')).rejects.toThrow(TypeError);
  });

  it('ignores a profile that answers after the teacher chose a locale', async () => {
    const profile = deferred();
    const api = renderProbe({ loadProfileLocale: () => profile.promise, initialLocale: () => 'en_US' });

    await act(async () => {
      await api.current.setLocale('es_CL');
    });
    await act(async () => {
      profile.resolve('en_US');
      await profile.promise;
    });
    expect(screen.getByTestId('locale')).toHaveTextContent('es_CL');
  });

  it('interpolates placeholders, and shows a missing key as is', () => {
    renderProbe({ initialLocale: () => 'en_US' }, [
      ['launch_wizard_time_phases_all', { minutes: 7 }],
      ['no_such_key_in_any_catalog']
    ]);

    expect(screen.getByText('Every phase has a duration · 7 min in all.')).toBeInTheDocument();
    expect(screen.getByText('no_such_key_in_any_catalog')).toBeInTheDocument();
  });

  it.each([['en_US', 'Play video: Trolley'], ['es_CL', 'Reproducir video: Trolley']])(
    'gives the shared components their texts in %s',
    (locale, text) => {
      render(
        <TeacherI18nProvider loadProfileLocale={neverAnswers} initialLocale={() => locale}>
          <SharedComponentProbe />
        </TeacherI18nProvider>
      );

      expect(screen.getByText(text)).toBeInTheDocument();
    }
  );
});

describe('buildTeacherCatalogs', () => {
  const sources = {
    en_US: { greeting: 'Hello {{name}}', only_english: 'Only in English' },
    es_CL: { greeting: 'Hola {{name}}' }
  };
  const components = {
    en_US: { sessionDetail: { caseTab: 'Case' } },
    es_CL: { sessionDetail: { caseTab: 'Caso' } }
  };

  it('shows the en_US text for a key that es_CL lacks', () => {
    const catalogs = buildTeacherCatalogs(sources, components);

    expect(catalogs.es_CL.greeting).toBe('Hola {{name}}');
    expect(catalogs.es_CL.only_english).toBe('Only in English');
    expect(catalogs.es_CL.sessionDetail.caseTab).toBe('Caso');
    expect(catalogs.en_US.sessionDetail.caseTab).toBe('Case');
  });
});
