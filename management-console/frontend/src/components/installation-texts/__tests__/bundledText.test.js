import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { parseLegalMarkdown } from '../../../utils/legalMarkdown.js';
import {
  authBaseUrlFor,
  bundledTextVariables,
  hasSitePathLinks,
  prepareBundledText,
  rewriteSitePathLinks
} from '../bundledText.js';
import { bundledTextState, loadPreparedBundledText } from '../useBundledText.js';

const CONTENT = new URL('../../../content/', import.meta.url);

function bundled(path) {
  return readFileSync(new URL(path, CONTENT), 'utf8');
}

const INSTITUTION = Object.freeze({
  name: 'Universidad de Valladolid',
  privacyContact: 'DPO <dpo@example.org>',
  anonymizationDates: ['06-30'],
  aiServices: false
});

// Every link of a parsed tree, at any depth.
function links(nodes) {
  return nodes.flatMap((node) => [
    ...(node.type === 'link' ? [node.href] : []),
    ...links(node.children || []),
    ...links(node.items || [])
  ]);
}

function plainText(nodes) {
  return nodes.map((node) => node.value ?? plainText([...(node.children || []), ...(node.items || [])])).join(' ');
}

describe('bundled text values', () => {
  it('uses the installation values, escaped as the auth frontend escapes them', () => {
    expect(bundledTextVariables(INSTITUTION, 'es_CL')).toEqual({
      institutionName: 'Universidad de Valladolid',
      privacyContact: 'DPO \\<dpo\\@example\\.org\\>',
      anonymizationDates: '30 de junio',
      aiServices: false
    });
    expect(bundledTextVariables(INSTITUTION, 'en_US').anonymizationDates).toBe('June 30');
  });

  it("falls back to the auth frontend wording in the text's own language", () => {
    expect(bundledTextVariables(null, 'es_CL')).toEqual({
      institutionName: 'la institución operadora de esta instalación de EthicApp',
      privacyContact: 'el contacto institucional de protección de datos',
      anonymizationDates: '',
      aiServices: false
    });
    expect(bundledTextVariables({ name: '  ', privacyContact: '' }, 'en_US').institutionName)
      .toBe('the institution operating this EthicApp installation');
  });
});

describe('site path links', () => {
  it('points them to the auth frontend when the console is served over https', () => {
    expect(authBaseUrlFor('https://ethicapp.example.org')).toBe('https://ethicapp.example.org/auth');
    expect(authBaseUrlFor('http://localhost')).toBe('');
    expect(authBaseUrlFor(undefined)).toBe('');

    expect(rewriteSitePathLinks('See the [Privacy Policy](/privacy) and [terms](/terms).', 'https://e.org/auth'))
      .toBe('See the [Privacy Policy](https://e.org/auth/privacy) and [terms](https://e.org/auth/terms).');
    expect(rewriteSitePathLinks('[x](//evil.example) [y](https://ok.example/a) [z](/privacy)', ''))
      .toBe('[x](//evil.example) [y](https://ok.example/a) [z](/privacy)');
    expect(rewriteSitePathLinks('[x](//evil.example)', 'https://e.org/auth')).toBe('[x](//evil.example)');
  });

  it('detects them', () => {
    expect(hasSitePathLinks('Read our [Privacy Policy](/privacy).')).toBe(true);
    expect(hasSitePathLinks('Read our [Privacy Policy](https://e.org/auth/privacy).')).toBe(false);
    expect(hasSitePathLinks('[x](//host/path)')).toBe(false);
    // The pattern is global; repeated calls must not depend on each other.
    expect(hasSitePathLinks('[a](/terms)')).toBe(true);
    expect(hasSitePathLinks('[a](/terms)')).toBe(true);
  });
});

describe('prepareBundledText', () => {
  it.each([
    ['legal/privacy', 'es_CL'],
    ['legal/privacy', 'en_US'],
    ['legal/terms', 'es_CL'],
    ['legal/terms', 'en_US'],
    ['notices/cookie', 'es_CL'],
    ['notices/cookie', 'en_US'],
    ['notices/sign-up', 'es_CL'],
    ['notices/sign-up', 'en_US']
  ])('leaves no template directive in %s %s and keeps every link working', (directory, locale) => {
    const markdown = bundled(`${directory}/${locale}.md`);
    const prepared = prepareBundledText({
      markdown,
      locale,
      institution: { ...INSTITUTION, aiServices: true },
      authBaseUrl: 'https://ethicapp.example.org/auth'
    });

    expect(prepared).not.toMatch(/\{\{/u);
    expect(hasSitePathLinks(prepared)).toBe(false);
    for (const href of links(parseLegalMarkdown(prepared))) {
      expect(href).toMatch(/^(https:\/\/|mailto:)/u);
    }
  });

  it('fills the privacy policy with the installation values', () => {
    const prepared = prepareBundledText({ markdown: bundled('legal/privacy/es_CL.md'), locale: 'es_CL', institution: INSTITUTION });
    const text = plainText(parseLegalMarkdown(prepared));

    expect(text).toContain('Universidad de Valladolid');
    // The contact shows as written, not as markup.
    expect(text).toContain('DPO <dpo@example.org>');
    expect(text).toContain('30 de junio');
    // Without https, the links to the site stay for the administrator to edit.
    expect(hasSitePathLinks(prepared)).toBe(true);
  });
});

describe('loadPreparedBundledText', () => {
  it('fills the text with the installation values', async () => {
    const result = await loadPreparedBundledText({
      documentKey: 'sign-up-notice',
      locale: 'en_US',
      origin: 'https://ethicapp.example.org',
      loadBundled: async () => 'Read our [Privacy Policy](/privacy), {{institutionName}}.',
      fetchValues: async () => INSTITUTION
    });

    expect(result).toEqual({
      text: 'Read our [Privacy Policy](https://ethicapp.example.org/auth/privacy), Universidad de Valladolid.',
      valuesUnavailable: false
    });
  });

  it('falls back to the generic wording when the values cannot be read', async () => {
    const result = await loadPreparedBundledText({
      documentKey: 'privacy',
      locale: 'en_US',
      origin: 'http://localhost',
      loadBundled: async () => '{{institutionName}}',
      fetchValues: vi.fn().mockRejectedValue(new Error('offline'))
    });

    expect(result).toEqual({ text: 'the institution operating this EthicApp installation', valuesUnavailable: true });
  });

  it('rejects when the bundled file cannot be loaded', async () => {
    await expect(loadPreparedBundledText({
      documentKey: 'privacy',
      locale: 'en_US',
      origin: '',
      loadBundled: async () => {
        throw new Error('missing');
      },
      fetchValues: async () => INSTITUTION
    })).rejects.toThrow('missing');
  });
});

describe('bundledTextState', () => {
  const ready = Object.freeze({ status: 'ready', text: 'Privacy', valuesUnavailable: false });

  it('is loading until an answer for the document and locale asked arrives', () => {
    expect(bundledTextState(null, 'privacy', 'en_US').status).toBe('loading');
    expect(bundledTextState({ documentKey: 'privacy', locale: 'en_US', state: ready }, 'privacy', 'en_US')).toBe(ready);
  });

  it('is loading again for another document or locale', () => {
    const answer = { documentKey: 'privacy', locale: 'en_US', state: ready };

    expect(bundledTextState(answer, 'terms', 'en_US')).toEqual({ status: 'loading', text: '', valuesUnavailable: false });
    expect(bundledTextState(answer, 'privacy', 'es_CL').status).toBe('loading');
  });
});
