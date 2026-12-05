import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { escapeMarkdownText, isAllowedLinkHref, parseLegalMarkdown } from './legalMarkdown.js';
import { renderLegalMarkdownTree } from './legalMarkdownElements.js';
import { formatAnonymizationDates, renderLegalTemplate } from './legalTemplate.js';

const CONTENT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../content');

// What a page shows for `markdown`, as static HTML. SiteLink stands in for
// react-router's Link.
function renderHtml(markdown, { allowSitePaths = false, newTabHint = '' } = {}) {
  function SiteLink({ href, children }) {
    return createElement('a', { href, 'data-site-link': '' }, children);
  }
  const nodes = renderLegalMarkdownTree(
    parseLegalMarkdown(markdown, { allowSitePaths }),
    createElement,
    { allowSitePaths, SiteLink, newTabHint }
  );
  return renderToStaticMarkup(createElement('article', null, ...nodes));
}

function body(html) {
  return html.replace(/^<article>/, '').replace(/<\/article>$/, '');
}

describe('parseLegalMarkdown: the agreed format', () => {
  test('headings, paragraphs, emphasis and soft breaks', () => {
    assert.deepEqual(parseLegalMarkdown('## 1. Responsable\n\nEl **responsable** es\n*la* _institución_.'), [
      { type: 'heading', level: 2, children: [{ type: 'text', value: '1. Responsable' }] },
      {
        type: 'paragraph',
        children: [
          { type: 'text', value: 'El ' },
          { type: 'strong', children: [{ type: 'text', value: 'responsable' }] },
          { type: 'text', value: ' es ' },
          { type: 'emphasis', children: [{ type: 'text', value: 'la' }] },
          { type: 'text', value: ' ' },
          { type: 'emphasis', children: [{ type: 'text', value: 'institución' }] },
          { type: 'text', value: '.' }
        ]
      }
    ]);
  });

  test('hard line breaks with a backslash or two trailing spaces', () => {
    assert.deepEqual(parseLegalMarkdown('Plaza de Santa Cruz 8\\\n47002 Valladolid  \nEspaña'), [
      {
        type: 'paragraph',
        children: [
          { type: 'text', value: 'Plaza de Santa Cruz 8' },
          { type: 'break' },
          { type: 'text', value: '47002 Valladolid' },
          { type: 'break' },
          { type: 'text', value: 'España' }
        ]
      }
    ]);
  });

  test('bulleted and numbered lists, nested, with the first number', () => {
    assert.deepEqual(parseLegalMarkdown('3. Acceso\n4. Supresión\n   - por correo'), [
      {
        type: 'list',
        ordered: true,
        start: 3,
        items: [
          { type: 'listItem', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Acceso' }] }] },
          {
            type: 'listItem',
            children: [
              { type: 'paragraph', children: [{ type: 'text', value: 'Supresión' }] },
              {
                type: 'list',
                ordered: false,
                start: null,
                items: [
                  { type: 'listItem', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'por correo' }] }] }
                ]
              }
            ]
          }
        ]
      }
    ]);
  });

  test('renders every construct of the format with the page classes', () => {
    const markdown = [
      '# Aviso',
      '',
      '### Derechos',
      '',
      '#### Plazos',
      '',
      'Texto con **negrita**, *cursiva* y un [enlace](https://www.uva.es/protecciondedatos).\\',
      'Escribe a [la delegada](mailto:delegado.proteccion.datos@uva.es) o a <dpo@example.org>.',
      '',
      '- uno',
      '- dos',
      '',
      '2. dos',
      '3. tres'
    ].join('\n');

    assert.equal(
      body(renderHtml(markdown, { newTabHint: 'se abre en una pestaña nueva' })),
      '<h2 class="h4 mt-4">Aviso</h2>'
      + '<h3 class="h5 mt-3">Derechos</h3>'
      + '<h4 class="h6 mt-3">Plazos</h4>'
      + '<p>Texto con <strong>negrita</strong>, <em>cursiva</em> y un '
      + '<a href="https://www.uva.es/protecciondedatos" target="_blank" rel="noopener noreferrer">enlace'
      + '<span class="visually-hidden"> (se abre en una pestaña nueva)</span></a>.<br/>'
      + 'Escribe a <a href="mailto:delegado.proteccion.datos@uva.es">la delegada</a> o a '
      + '<a href="mailto:dpo@example.org">dpo@example.org</a>.</p>'
      + '<ul><li>uno</li><li>dos</li></ul>'
      + '<ol start="2"><li>dos</li><li>tres</li></ol>'
    );
  });

  test('an empty or blank text has no blocks', () => {
    assert.deepEqual(parseLegalMarkdown(''), []);
    assert.deepEqual(parseLegalMarkdown('  \n\n \t'), []);
    assert.deepEqual(parseLegalMarkdown(null), []);
  });
});

describe('parseLegalMarkdown: untrusted input is shown inert', () => {
  test('raw HTML, blocks and inline, is literal text', () => {
    const markdown = '<script>alert(1)</script>\n\nHola <img src=x onerror="alert(1)"> <b>mundo</b>\n\n<div onclick="x()">bloque</div>';
    const html = renderHtml(markdown);

    assert.equal(
      body(html),
      '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>'
      + '<p>Hola &lt;img src=x onerror=&quot;alert(1)&quot;&gt; &lt;b&gt;mundo&lt;/b&gt;</p>'
      + '<p>&lt;div onclick=&quot;x()&quot;&gt;bloque&lt;/div&gt;</p>'
    );
    assert.doesNotMatch(html, /<(script|img|b|div)[\s>]/);
  });

  for (const destination of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    '&#106;avascript:alert(1)',
    'java&#x09;script:alert(1)',
    'javascript&colon;alert(1)',
    '%6Aavascript:alert(1)',
    ' javascript:alert(1)',
    'vbscript:msgbox(1)',
    'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
    'http://example.org',
    'ftp://example.org',
    '/privacy',
    'privacy',
    '//example.org',
    'https://',
    'https:example.org',
    'mailto:',
    ''
  ]) {
    test(`a link to "${destination}" stays literal text`, () => {
      const markdown = `Pulsa [aquí](${destination}) ahora.`;
      const tree = parseLegalMarkdown(markdown);

      assert.equal(tree.length, 1);
      assert.ok(tree[0].children.every((node) => node.type === 'text'), JSON.stringify(tree));
      assert.doesNotMatch(renderHtml(markdown), /<a[\s>]/);
    });
  }

  for (const autolink of ['<javascript:alert(1)>', '<data:text/html,x>', '<http://example.org>', '<ftp://example.org>']) {
    test(`the autolink ${autolink} stays literal text`, () => {
      assert.doesNotMatch(renderHtml(`Ver ${autolink}.`), /<a[\s>]/);
    });
  }

  test('a javascript: destination or another host stays literal even when site paths are allowed', () => {
    assert.doesNotMatch(renderHtml('[a](javascript:alert(1)) [b](//example.org) [c](http://example.org)', { allowSitePaths: true }), /<a[\s>]/);
  });

  test('a backslash after the leading slash is percent-encoded, so the path stays on this site', () => {
    assert.equal(
      body(renderHtml('[c](/\\example.org)', { allowSitePaths: true })),
      '<p><a href="/%5Cexample.org" data-site-link="">c</a></p>'
    );
  });

  test('images, code, block quotes, thematic breaks, setext headings and reference links are literal', () => {
    const markdown = [
      '![logo](https://example.org/x.png)',
      '',
      '    sangría',
      '',
      '```',
      'cerco',
      '```',
      '',
      '> cita',
      '',
      '---',
      '',
      'Título',
      '======',
      '',
      '[ref][1] `código`',
      '',
      '[1]: https://example.org'
    ].join('\n');
    const html = renderHtml(markdown);

    assert.doesNotMatch(html, /<(img|pre|code|blockquote|hr|h1)[\s>/]/);
    assert.match(html, /!<a href="https:\/\/example.org\/x.png"/);
    assert.match(html, /&gt; cita/);
    assert.match(html, /`código`/);
    assert.match(html, /\[1\]: https:\/\/example.org/);
  });

  test('a link destination is percent-encoded, so it cannot break out of its attribute', () => {
    const html = renderHtml('[a](https://example.org/"onmouseover="alert(1))');

    assert.match(html, /href="https:\/\/example.org\/%22onmouseover=%22alert\(1\)"/);
  });

  test('a link title is dropped and a link without text shows its destination', () => {
    assert.equal(
      body(renderHtml('[](https://example.org) [a](https://example.org "título")')),
      '<p><a href="https://example.org" target="_blank" rel="noopener noreferrer">https://example.org</a> '
      + '<a href="https://example.org" target="_blank" rel="noopener noreferrer">a</a></p>'
    );
  });

  test('entities and escapes are decoded into text, never into markup', () => {
    assert.equal(body(renderHtml('&lt;b&gt;x&lt;/b&gt; \\*no\\* &amp;')), '<p>&lt;b&gt;x&lt;/b&gt; *no* &amp;</p>');
  });

  test('the element mapping ignores a destination the parser should never produce', () => {
    const tree = [{ type: 'paragraph', children: [{ type: 'link', href: 'javascript:alert(1)', children: [{ type: 'text', value: 'x' }] }] }];
    const html = renderToStaticMarkup(createElement('div', null, ...renderLegalMarkdownTree(tree, createElement)));

    assert.equal(html, '<div><p>x</p></div>');
  });

  test('isAllowedLinkHref accepts https URLs and mailto addresses, and site paths only when asked', () => {
    assert.equal(isAllowedLinkHref('https://www.uva.es'), true);
    assert.equal(isAllowedLinkHref('HTTPS://www.uva.es'), true);
    assert.equal(isAllowedLinkHref('mailto:dpo@uva.es'), true);
    assert.equal(isAllowedLinkHref('/terms'), false);
    assert.equal(isAllowedLinkHref('/terms', { allowSitePaths: true }), true);
    assert.equal(isAllowedLinkHref('//example.org', { allowSitePaths: true }), false);
    assert.equal(isAllowedLinkHref('http://www.uva.es'), false);
    assert.equal(isAllowedLinkHref(undefined), false);
  });
});

describe('escapeMarkdownText', () => {
  for (const value of [
    'Ana Pérez <dpo@example.org>',
    '**Universidad** _de_ [Ejemplo](https://example.org) `x` &amp; \\ # 1. - !',
    '<script>alert(1)</script>'
  ]) {
    test(`a template value reads back as written: ${value}`, () => {
      assert.deepEqual(parseLegalMarkdown(`Contacto: ${escapeMarkdownText(value)}.`), [
        { type: 'paragraph', children: [{ type: 'text', value: `Contacto: ${value}.` }] }
      ]);
    });
  }

  test('a line break in a value cannot start a block', () => {
    assert.deepEqual(parseLegalMarkdown(`Hola ${escapeMarkdownText('x\n## y\n- z')}`), [
      { type: 'paragraph', children: [{ type: 'text', value: 'Hola x ## y - z' }] }
    ]);
  });
});

describe('the bundled texts', () => {
  // As LegalDocumentPage passes them: text values escaped.
  const VARIABLES = {
    institutionName: escapeMarkdownText('Example University'),
    privacyContact: escapeMarkdownText('Privacy Officer <privacy@example.com>'),
    anonymizationDates: escapeMarkdownText(formatAnonymizationDates(['06-30'], 'es_CL')),
    aiServices: true
  };

  const files = [
    'legal/privacy/es_CL.md',
    'legal/privacy/en_US.md',
    'legal/terms/es_CL.md',
    'legal/terms/en_US.md',
    'notices/cookie/es_CL.md',
    'notices/cookie/en_US.md',
    'notices/sign-up/es_CL.md',
    'notices/sign-up/en_US.md'
  ];

  for (const file of files) {
    test(`${file} renders with no Markdown left as text and only links to this site`, () => {
      const markdown = renderLegalTemplate(readFileSync(path.join(CONTENT_DIR, file), 'utf8'), VARIABLES);
      const html = renderHtml(markdown, { allowSitePaths: true });
      const text = html.replace(/<[^>]+>/g, '');

      assert.doesNotMatch(text, /\*\*|\]\(|\{\{|\\|^#/m);
      if (file.startsWith('legal/privacy/')) {
        assert.match(html, /<strong>Privacy Officer &lt;privacy@example.com&gt;<\/strong>/);
      }
      for (const [, attributes] of html.matchAll(/<a ([^>]*)>/g)) {
        assert.match(attributes, /^href="\/(privacy|terms)" data-site-link=""$/);
      }
      const sourceHeadings = markdown.split('\n').filter((line) => /^#{2,3} /.test(line)).length;
      assert.equal((html.match(/<h[23] /g) || []).length, sourceHeadings);
    });
  }

  test('the bundled sign-up notice links to the privacy policy in both locales', () => {
    assert.match(renderHtml(readFileSync(path.join(CONTENT_DIR, 'notices/sign-up/es_CL.md'), 'utf8'), { allowSitePaths: true }),
      /en nuestra <a href="\/privacy" data-site-link="">Política de Privacidad<\/a>\.<\/p>/);
    assert.match(renderHtml(readFileSync(path.join(CONTENT_DIR, 'notices/sign-up/en_US.md'), 'utf8'), { allowSitePaths: true }),
      /in our <a href="\/privacy" data-site-link="">Privacy Policy<\/a>\.<\/p>/);
  });
});
