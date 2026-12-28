import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPdfFallbackUrl, getPdfUrl, getRenderedImages } from '../caseDocument.js';

const PDF = '/uploads/cases/7/case.pdf';

test('the PDF URL is the content representation, else the fallback URL', () => {
  const caseDocument = { representations: [{ rel: 'content', href: PDF }] };
  assert.equal(getPdfUrl(caseDocument, '/other.pdf'), PDF);
  assert.equal(getPdfUrl({ representations: [] }, '/other.pdf'), '/other.pdf');
  assert.equal(getPdfUrl(null, undefined), '');
});

test('rendered pages come from the document representation, in page order', () => {
  const caseDocument = {
    documentRepresentation: {
      content: {
        images: [
          { pageNumber: 2, url: '/r/2.png' },
          { sequenceNumber: 1, url: '/r/1.png' },
          { pageNumber: 3, url: '' }
        ]
      }
    },
    renderedImages: [{ url: '/legacy.png' }]
  };
  assert.deepEqual(getRenderedImages(caseDocument).map(({ sequenceNumber, src }) => [sequenceNumber, src]), [
    [1, '/r/1.png'],
    [2, '/r/2.png']
  ]);
});

test('without a document representation, the legacy rendered images are used', () => {
  const images = getRenderedImages({ renderedImages: [{ dataUri: 'data:image/png;base64,AA' }] });
  assert.deepEqual(images.map(({ sequenceNumber, src }) => [sequenceNumber, src]), [[1, 'data:image/png;base64,AA']]);
});

test('otherwise rendered-image representations with an image type are used', () => {
  const caseDocument = {
    representations: [
      { rel: 'content', href: PDF, mediaType: 'application/pdf' },
      { rel: 'rendered-image', href: '/p/2.png', mediaType: 'image/png', pageNumber: 2, width: 800, height: 1100 },
      { rel: 'rendered-image', href: '/p/1.png', mediaType: 'image/png', pageNumber: 1 },
      { rel: 'rendered-image', href: '/p/x.txt', mediaType: 'text/plain' }
    ]
  };
  const images = getRenderedImages(caseDocument);
  assert.deepEqual(images.map((image) => image.src), ['/p/1.png', '/p/2.png']);
  assert.deepEqual(images[1], {
    sequenceNumber: 2, pageNumber: 2, contentType: 'image/png', src: '/p/2.png', width: 800, height: 1100
  });
  assert.deepEqual(getRenderedImages(undefined), []);
});

test('the embedded PDF hides the viewer toolbar unless the URL has a fragment', () => {
  assert.equal(buildPdfFallbackUrl(` ${PDF} `), `${PDF}#toolbar=0&navpanes=0&scrollbar=1`);
  assert.equal(buildPdfFallbackUrl(`${PDF}#page=2`), `${PDF}#page=2`);
  assert.equal(buildPdfFallbackUrl('  '), '');
  assert.equal(buildPdfFallbackUrl(null), '');
});
