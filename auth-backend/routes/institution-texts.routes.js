import express from 'express';

import db from '../config/database.js';
import authMessages from '../i18n/messages/auth-messages.js';
import { translateMessage } from '../i18n/locale.js';
import { isTextDocumentKey, isTextLocale } from '../services/institution-texts.js';
import { createBundledTextIdentity, findCurrentText } from '../services/text-acceptance.js';

const bundledTextIdentity = createBundledTextIdentity();

const router = express.Router();

// The effective text of a legal or informational document in a locale (epic
// #1245), public and read-only, for the auth frontend's legal pages, cookie
// notice and sign-up notice. See services/institution-texts.js for the
// response.
//
// Caching: `no-cache` with an ETag. A browser or proxy may keep the response
// but must ask again before each use; an unchanged text answers 304 without
// a body. A text published in the management console therefore shows at the
// next page load, never after a max-age, and the version the page reports is
// the one in force when it was shown, which the acceptance record (#1250)
// relies on. Express derives the ETag from the body and answers conditional
// requests itself.
router.get('/texts/:documentKey/:locale', async (req, res, next) => {
  const { documentKey, locale } = req.params;

  if (!isTextDocumentKey(documentKey) || !isTextLocale(locale)) {
    return res.status(404).json({ error: translateMessage(req, 'textNotFound', authMessages) });
  }

  try {
    // bundledRevision and bundledSha256 name the bundled file while it
    // applies; the sign-up form sends them back with the acceptance (#1250).
    const text = await findCurrentText(db, documentKey, locale);
    res.set('Cache-Control', 'no-cache');
    return res.status(200).json(text);
  } catch (error) {
    return next(error);
  }
});

// The bundled file this release ships for a document and locale, whatever
// text applies now (#1250): { documentKey, locale, revision, sha256 }, its
// acceptance revision and hash. The management console records the revision
// on a return to the bundled text and compares acceptances with it; it holds
// nothing private.
router.get('/texts/:documentKey/:locale/bundled', async (req, res, next) => {
  const { documentKey, locale } = req.params;

  if (!isTextDocumentKey(documentKey) || !isTextLocale(locale)) {
    return res.status(404).json({ error: translateMessage(req, 'textNotFound', authMessages) });
  }

  try {
    const { revision, sha256 } = await bundledTextIdentity(documentKey, locale);
    res.set('Cache-Control', 'no-cache');
    return res.status(200).json({ documentKey, locale, revision, sha256 });
  } catch (error) {
    return next(error);
  }
});

export default router;
