// The case document's representations (#1508, moved from ethicapp-student):
// its rendered page images, in order, when the PDF render worker produced
// them, and the protected PDF to fall back to while they are pending, failed or
// missing. Kept free of React so the node tests can check it directly.

function getContentRepresentation(caseDocument) {
  if (!caseDocument || !Array.isArray(caseDocument.representations)) {
    return null;
  }

  return caseDocument.representations.find((representation) => representation.rel === 'content') ?? null;
}

/** The PDF's URL: the `content` representation, else `fallbackUrl`, else empty. */
export function getPdfUrl(caseDocument, fallbackUrl) {
  const contentUrl = getContentRepresentation(caseDocument)?.href ?? '';
  return contentUrl || fallbackUrl || '';
}

/**
 * The rendered pages as `{ sequenceNumber, src, ... }`, sorted, from the
 * document representation, the legacy `renderedImages` or the `rendered-image`
 * representations, in that order. Pages without a source are dropped.
 */
export function getRenderedImages(caseDocument) {
  const documentImages = caseDocument?.documentRepresentation?.content?.images;
  const renderedImages = Array.isArray(documentImages) ? documentImages : caseDocument?.renderedImages;

  if (Array.isArray(renderedImages) && renderedImages.length > 0) {
    return renderedImages
      .map((image, index) => ({
        ...image,
        sequenceNumber: image.sequenceNumber || image.pageNumber || index + 1,
        src: image.url || image.dataUri || ''
      }))
      .filter((image) => image.src)
      .sort((left, right) => left.sequenceNumber - right.sequenceNumber);
  }

  if (!Array.isArray(caseDocument?.representations)) {
    return [];
  }

  return caseDocument.representations
    .filter((representation) => (
      representation.rel === 'rendered-image' && /^image\//.test(representation.mediaType ?? '')
    ))
    .map((representation, index) => ({
      sequenceNumber: representation.sequenceNumber || representation.pageNumber || index + 1,
      pageNumber: representation.pageNumber,
      contentType: representation.mediaType,
      src: representation.href,
      width: representation.width,
      height: representation.height
    }))
    .filter((image) => image.src)
    .sort((left, right) => left.sequenceNumber - right.sequenceNumber);
}

/** The URL of the embedded PDF, with the viewer's toolbar hidden unless it has a fragment already. */
export function buildPdfFallbackUrl(pdfUrl) {
  if (typeof pdfUrl !== 'string' || pdfUrl.trim().length === 0) {
    return '';
  }

  const normalizedPdfUrl = pdfUrl.trim();
  const hash = '#toolbar=0&navpanes=0&scrollbar=1';
  return normalizedPdfUrl.includes('#') ? normalizedPdfUrl : `${normalizedPdfUrl}${hash}`;
}
