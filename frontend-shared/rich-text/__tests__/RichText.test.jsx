import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { I18nContext } from '../../i18n/i18nContext.js';
import RichText from '../RichText.jsx';

// A component test of shared code, run by the teacher app's Vitest suite
// (#1512): it resolves markdown-it and React from the app, as the bundle does.
// The parser and the element mapping have their own Node tests beside this file.
function renderRichText(props) {
  const t = (key) => (key === 'sessionDetail.linkOpensInNewTab' ? 'opens in a new tab' : key);
  return render(
    <I18nContext.Provider value={{ locale: 'en_US', t }}>
      <RichText {...props} />
    </I18nContext.Provider>
  );
}

describe('RichText', () => {
  it('renders text/markdown as elements, with links that open in a new tab', () => {
    renderRichText({
      text: 'Read **the case** at [the library](https://example.org/case).',
      contentType: 'text/markdown'
    });

    expect(screen.getByText('the case').tagName).toBe('STRONG');
    const link = screen.getByRole('link', { name: /the library/u });
    expect(link).toHaveAttribute('href', 'https://example.org/case');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveTextContent('opens in a new tab');
  });

  it('shows any other content type as plain text, in the requested element', () => {
    const { container } = renderRichText({ text: '**not bold**', contentType: 'text/plain', as: 'section' });

    expect(container.querySelector('section.rich-text')).toHaveTextContent('**not bold**');
    expect(container.querySelector('strong')).toBeNull();
  });
});
