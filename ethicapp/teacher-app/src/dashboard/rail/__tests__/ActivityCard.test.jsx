// The rail's "Activity" card (#1528): its links to the design's viewer and
// the case's page are router links, so following one stays in the app
// without a page load (#1626).
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { describe, expect, it } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import ActivityCard from '../ActivityCard.jsx';

const ENGLISH = Object.freeze({
  locale: 'en_US',
  t: createCatalogTranslator(TEACHER_CATALOGS, 'en_US', 'en_US')
});

const DESCRIPTOR = Object.freeze({
  description: 'Ethics seminar',
  designId: 7,
  designTitle: 'Privacy design',
  time: '2026-12-01T12:00:00.000Z'
});

const DESIGN_CASE = Object.freeze({ id: 3, title: 'The report', authorFirstname: 'Ana', authorLastname: 'Rojas' });

function LocationProbe() {
  return <output data-testid="location">{useLocation().pathname}</output>;
}

function renderCard({ designCase = DESIGN_CASE } = {}) {
  return render(
    <I18nContext.Provider value={ENGLISH}>
      <MemoryRouter basename="/teacher" initialEntries={['/teacher/activities/12']}>
        <Routes>
          <Route
            path="activities/:id"
            element={<ActivityCard descriptor={DESCRIPTOR} designCase={designCase} open onToggle={() => {}} />}
          />
          <Route path="designs/:id" element={<p>Design viewer</p>} />
          <Route path="cases/:id" element={<p>Case page</p>} />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    </I18nContext.Provider>
  );
}

describe('ActivityCard', () => {
  it('links the design to its viewer through the router', () => {
    renderCard();
    const link = screen.getByRole('link', { name: 'Privacy design' });
    expect(link).toHaveAttribute('href', '/teacher/designs/7');

    fireEvent.click(link);
    expect(screen.getByTestId('location')).toHaveTextContent('/designs/7');
    expect(screen.getByText('Design viewer')).toBeInTheDocument();
  });

  it('links the case to its page through the router', () => {
    renderCard();
    const link = screen.getByRole('link', { name: 'The report (Ana Rojas)' });
    expect(link).toHaveAttribute('href', '/teacher/cases/3');

    fireEvent.click(link);
    expect(screen.getByTestId('location')).toHaveTextContent('/cases/3');
    expect(screen.getByText('Case page')).toBeInTheDocument();
  });

  it('draws no case link while the design has no case', () => {
    renderCard({ designCase: null });
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });
});
