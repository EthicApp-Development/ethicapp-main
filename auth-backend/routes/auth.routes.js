import crypto from 'node:crypto';
import express from 'express';
import bcrypt from 'bcrypt';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse
} from '@simplewebauthn/server';

import db from '../config/database.js';
import mailService from '../services/mail.service.js';
import recaptchaService from '../services/recaptcha.service.js';
import authMessages from '../i18n/messages/auth-messages.js';
import { inferPreferredLocaleFromRequest, normalizePreferredLocale, translateMessage } from '../i18n/locale.js';
import { csrfTokenHandler } from '../middleware/csrfProtection.js';
import { hasLiveSignedInSession } from '../middleware/sessionPolicy.js';
import { getPasswordPolicy, isStrongPassword } from '../services/password-policy.js';
import passwordResetService from '../services/password-reset.service.js';
import { hasAiAdditionsConnection, parseAnonymizationSchedule } from '../services/installation-facts.js';
import {
  NEW_ACCOUNT_REFUSALS,
  hasRequiredNewAccountFields,
  isUniqueMailViolation,
  newAccountFieldsRefusal,
  newAccountFullName,
  readNewAccountFields
} from '../services/new-account.js';
import { getPostLoginRedirect, getRoleHome } from '../services/role-homes.js';
import { establishSignInSession, startTextAcceptanceStep } from '../services/sign-in-session.js';
import { TextChangedError, acceptShownText, findPendingTexts } from '../services/text-acceptance.js';
import { ACCEPTANCE_CONTEXTS, readSignUpTexts } from '../services/text-acceptance-rules.js';

const router = express.Router();

const SALT_ROUNDS = Number(process.env.BCRYPT_SALT_ROUNDS || 10);
const RESET_TOKEN_TTL_MINUTES = Number(process.env.RESET_TOKEN_TTL_MINUTES || 60);
const PASSKEY_REGISTRATION_TIMEOUT_MS = Number(process.env.WEBAUTHN_REGISTRATION_TIMEOUT_MS || 60000);
const PASSKEY_AUTHENTICATION_TIMEOUT_MS = Number(process.env.WEBAUTHN_AUTHENTICATION_TIMEOUT_MS || 60000);

function sha256Hex(value) {
  return crypto
    .createHash('sha256')
    .update(value)
    .digest('hex');
}

function generateResetToken() {
  return crypto.randomBytes(32).toString('hex');
}

// The acceptance page of the auth frontend, where a sign-in with a legal
// text to accept continues (routes/text-acceptance.routes.js).
const TEXT_ACCEPTANCE_PAGE = '/auth/accept-texts';

function isUniqueViolation(err) {
  return err && err.code === '23505';
}

function ensureAuthenticatedAdmin(req, res) {
  if (!req.isAuthenticated || !req.isAuthenticated()) {
    res.status(401).json({
      error: t(req, 'unauthenticated')
    });
    return false;
  }

  if (!req.user || req.user.role !== 'S') {
    res.status(403).json({
      error: t(req, 'unauthorized')
    });
    return false;
  }

  return true;
}

function getRequestOrigin(req) {
  const configuredOrigin = (process.env.WEBAUTHN_ORIGIN || '').trim();

  if (configuredOrigin) {
    return configuredOrigin;
  }

  const requestOrigin = (req.get('Origin') || '').trim();

  if (requestOrigin) {
    return requestOrigin;
  }

  return `${req.protocol}://${req.get('host')}`;
}

function getWebAuthnRpId(req) {
  const configuredRpId = (process.env.WEBAUTHN_RP_ID || '').trim();

  if (configuredRpId) {
    return configuredRpId;
  }

  const origin = new URL(getRequestOrigin(req));
  return origin.hostname;
}

function getWebAuthnRpName() {
  return (process.env.WEBAUTHN_RP_NAME || 'EthicApp').trim();
}

function getUserDisplayName(user) {
  const displayName = [user.firstname, user.lastname].filter(Boolean).join(' ').trim();
  return displayName || user.mail;
}

function formatInstitutionContact(row) {
  if (!row) {
    return '';
  }

  const displayName = [row.firstname, row.lastname].filter(Boolean).join(' ').trim();
  const email = String(row.email || '').trim();

  if (displayName && email) {
    return `${displayName} <${email}>`;
  }

  return email || displayName;
}

function cleanPasskeyName(name) {
  const cleanName = String(name || '').trim();
  return cleanName ? cleanName.slice(0, 120) : null;
}

async function loadActiveUserForAdmin(userId) {
  const userResult = await db.query(
    `
      SELECT id, mail, password_bcrypt, firstname, lastname
      FROM users
      WHERE id = $1
        AND active = true
      LIMIT 1
    `,
    [userId]
  );

  return userResult.rowCount > 0 ? userResult.rows[0] : null;
}

async function verifyCurrentAdminPassword(req, res, password) {
  if (!password) {
    res.status(400).json({
      error: t(req, 'requiredFieldsMissing')
    });
    return null;
  }

  const user = await loadActiveUserForAdmin(req.user.id);

  if (!user) {
    res.status(401).json({
      error: t(req, 'wrongCredentials')
    });
    return null;
  }

  const validPassword = await bcrypt.compare(password, user.password_bcrypt || '');

  if (!validPassword) {
    res.status(401).json({
      error: t(req, 'wrongCredentials')
    });
    return null;
  }

  return user;
}

function mapPasskeyRow(row) {
  return {
    id: row.id,
    name: row.name || '',
    credential_device_type: row.credential_device_type || '',
    credential_backed_up: row.credential_backed_up === true,
    transports: Array.isArray(row.transports) ? row.transports : [],
    created_at: row.created_at,
    last_used_at: row.last_used_at
  };
}

async function listPasskeysForUser(userId) {
  const result = await db.query(
    `
      SELECT
        id,
        name,
        credential_device_type,
        credential_backed_up,
        transports,
        created_at,
        last_used_at
      FROM user_passkeys
      WHERE user_id = $1
      ORDER BY created_at DESC, id DESC
    `,
    [userId]
  );

  return result.rows.map(mapPasskeyRow);
}

async function listPasskeyCredentialsForUser(userId) {
  const result = await db.query(
    `
      SELECT credential_id, transports
      FROM user_passkeys
      WHERE user_id = $1
      ORDER BY created_at DESC, id DESC
    `,
    [userId]
  );

  return result.rows.map((passkey) => ({
    id: passkey.credential_id,
    transports: Array.isArray(passkey.transports) ? passkey.transports : undefined
  }));
}

function duplicateEmailResponse(req) {
  return {
    error: t(req, 'emailAlreadyRegistered'),
    code: 'email_already_registered',
    recovery_path: '/forgot'
  };
}

async function createSingleUseTokenForEmail(email, purpose = 'password_reset', queryable = db) {
  const rawToken = generateResetToken();
  const tokenDigest = sha256Hex(rawToken);

  await queryable.query(
    `
      DELETE FROM pass_reset
      WHERE lower(mail) = lower($1)
        AND token_purpose = $2
    `,
    [email, purpose]
  );
  await queryable.query(
    `
      INSERT INTO pass_reset (mail, token, ctime, token_purpose)
      VALUES ($1, $2, NOW(), $3)
    `,
    [email, tokenDigest, purpose]
  );

  return rawToken;
}



function t(req, key) {
  return translateMessage(req, key, authMessages);
}

router.get('/csrf-token', csrfTokenHandler);

// The password strength limits, public and read-only: the frontends build
// their live checklists from them. The routes that set a password decide.
router.get('/password-policy', (req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  return res.status(200).json(getPasswordPolicy());
});

router.get('/institution', async (req, res, next) => {
  try {
    const institutionResult = await db.query(
      `
        SELECT name
        FROM institution
        WHERE id = 1
        LIMIT 1
      `
    );

    const contactResult = await db.query(
      `
        SELECT firstname, lastname, email
        FROM institutional_contacts
        WHERE institution_id = 1
          AND contact_type = 'data_privacy'
        LIMIT 1
      `
    );

    return res.status(200).json({
      name: String(institutionResult.rows[0]?.name || '').trim(),
      privacyContact: formatInstitutionContact(contactResult.rows[0]),
      // What the bundled legal texts state about this installation (#1246).
      anonymizationDates: parseAnonymizationSchedule(
        process.env.STUDENT_ANONYMIZATION_WINDOW_SCHEDULE
      ),
      aiServices: await hasAiAdditionsConnection(db)
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/login', async (req, res) => {
  try {
    const username = (req.body.username || '').trim();
    const password = req.body.password || '';

    if (!username || !password) {
      return res.status(400).json({
        error: t(req, 'invalidCredentials')
      });
    }

    // The email is the account identifier, and users_mail_lower_unique keeps
    // at most one account per email, whatever the letter case.
    const userResult = await db.query(
      `
        SELECT
          id,
          mail,
          role,
          auth_provider,
          active,
          email_confirmed,
          password_bcrypt,
          session_version,
          preferred_locale
        FROM users
        WHERE active = true
          AND email_confirmed = true
          AND lower(mail) = lower($1)
        LIMIT 1
      `,
      [username]
    );

    if (userResult.rowCount === 0) {
      return res.status(401).json({
        error: t(req, 'wrongCredentials')
      });
    }

    const user = userResult.rows[0];
    const validPassword = await bcrypt.compare(password, user.password_bcrypt);

    if (!validPassword) {
      return res.status(401).json({
        error: t(req, 'wrongCredentials')
      });
    }

    // A legal text the account has not accepted in its effective version
    // (epic #1245, #1250): the session is not established until it is
    // accepted. The page continues at the acceptance step.
    const pendingTexts = await findPendingTexts(db, {
      userId: user.id,
      locale: normalizePreferredLocale(user.preferred_locale)
    });

    if (pendingTexts.length > 0) {
      await startTextAcceptanceStep(req, user);
      return res.json({
        message: t(req, 'textAcceptanceRequired'),
        acceptanceRequired: true,
        redirectTo: TEXT_ACCEPTANCE_PAGE
      });
    }

    await db.query(
      `
        UPDATE users
        SET last_login_at = NOW()
        WHERE id = $1
      `,
      [user.id]
    );

    await establishSignInSession(req, user);

    return res.json({
      message: t(req, 'loginSuccess'),
      redirectTo: getPostLoginRedirect(user.role)
    });
  } catch (err) {
    console.error('LOGIN ERROR:', err);
    return res.status(500).json({
      error: t(req, 'internalServerError')
    });
  }
});

router.post('/admin/verify-password', async (req, res) => {
  try {
    if (!ensureAuthenticatedAdmin(req, res)) {
      return undefined;
    }

    const password = req.body.password || '';

    const user = await verifyCurrentAdminPassword(req, res, password);
    if (!user) {
      return undefined;
    }

    return res.status(200).json({
      ok: true
    });
  } catch (err) {
    console.error('ADMIN VERIFY PASSWORD ERROR:', err);
    return res.status(500).json({
      error: t(req, 'internalServerError')
    });
  }
});

router.post('/admin/change-password', async (req, res) => {
  try {
    if (!ensureAuthenticatedAdmin(req, res)) {
      return undefined;
    }

    const currentPassword = req.body.current_password || '';
    const newPassword = req.body.new_password || '';
    const passwordConfirmation = req.body.password_confirmation || '';

    if (!currentPassword || !newPassword || !passwordConfirmation) {
      return res.status(400).json({
        error: t(req, 'requiredFieldsMissing')
      });
    }

    if (newPassword !== passwordConfirmation) {
      return res.status(400).json({
        error: t(req, 'passwordsDoNotMatch')
      });
    }

    if (!isStrongPassword(newPassword)) {
      return res.status(400).json({
        error: t(req, 'weakPassword')
      });
    }

    const user = await verifyCurrentAdminPassword(req, res, currentPassword);
    if (!user) {
      return undefined;
    }

    const newPasswordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);

    await db.query(
      `
        UPDATE users
        SET password_bcrypt = $1,
            session_version = session_version + 1
        WHERE id = $2
      `,
      [newPasswordHash, req.user.id]
    );

    return res.status(200).json({
      message: t(req, 'passwordUpdated')
    });
  } catch (err) {
    console.error('ADMIN CHANGE PASSWORD ERROR:', err);
    return res.status(500).json({
      error: t(req, 'internalServerError')
    });
  }
});

router.post('/admin/password-reset', async (req, res) => {
  try {
    if (!ensureAuthenticatedAdmin(req, res)) {
      return undefined;
    }

    const email = (req.body.email || '').trim().toLowerCase();

    if (!email) {
      return res.status(400).json({
        error: t(req, 'emailRequired')
      });
    }

    const rawToken = await createSingleUseTokenForEmail(email);
    const preferredLocale = normalizePreferredLocale(req.body.preferred_locale || inferPreferredLocaleFromRequest(req));

    await mailService.sendPasswordResetEmail({
      to: email,
      rawToken,
      preferredLocale
    });

    return res.status(200).json({
      message: t(req, 'forgotSuccess')
    });
  } catch (err) {
    console.error('ADMIN PASSWORD RESET ERROR:', err);
    return res.status(500).json({
      error: t(req, 'internalServerError')
    });
  }
});

router.get('/admin/passkeys', async (req, res) => {
  try {
    if (!ensureAuthenticatedAdmin(req, res)) {
      return undefined;
    }

    const passkeys = await listPasskeysForUser(req.user.id);

    return res.status(200).json({ passkeys });
  } catch (err) {
    console.error('ADMIN LIST PASSKEYS ERROR:', err);
    return res.status(500).json({
      error: t(req, 'internalServerError')
    });
  }
});

router.post('/admin/passkeys/registration-options', async (req, res) => {
  try {
    if (!ensureAuthenticatedAdmin(req, res)) {
      return undefined;
    }

    const password = req.body.password || '';
    const user = await verifyCurrentAdminPassword(req, res, password);

    if (!user) {
      return undefined;
    }

    const existingPasskeysResult = await db.query(
      `
        SELECT credential_id, transports
        FROM user_passkeys
        WHERE user_id = $1
      `,
      [req.user.id]
    );

    const options = await generateRegistrationOptions({
      rpName: getWebAuthnRpName(),
      rpID: getWebAuthnRpId(req),
      userID: new TextEncoder().encode(String(user.id)),
      userName: user.mail,
      userDisplayName: getUserDisplayName(user),
      timeout: PASSKEY_REGISTRATION_TIMEOUT_MS,
      attestationType: 'none',
      excludeCredentials: existingPasskeysResult.rows.map((passkey) => ({
        id: passkey.credential_id,
        transports: Array.isArray(passkey.transports) ? passkey.transports : undefined
      })),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred'
      }
    });

    req.session.passkeyRegistration = {
      challenge: options.challenge,
      userId: req.user.id,
      rpId: getWebAuthnRpId(req),
      origin: getRequestOrigin(req)
    };

    return res.status(200).json(options);
  } catch (err) {
    console.error('ADMIN PASSKEY REGISTRATION OPTIONS ERROR:', err);
    return res.status(500).json({
      error: t(req, 'internalServerError')
    });
  }
});

router.post('/admin/passkeys/register', async (req, res) => {
  try {
    if (!ensureAuthenticatedAdmin(req, res)) {
      return undefined;
    }

    const registrationState = req.session.passkeyRegistration;

    if (!registrationState || registrationState.userId !== req.user.id) {
      return res.status(400).json({
        error: t(req, 'passkeyRegistrationExpired')
      });
    }

    const verification = await verifyRegistrationResponse({
      response: req.body.credential,
      expectedChallenge: registrationState.challenge,
      expectedOrigin: registrationState.origin,
      expectedRPID: registrationState.rpId,
      requireUserVerification: false
    });

    if (!verification.verified || !verification.registrationInfo) {
      delete req.session.passkeyRegistration;
      return res.status(400).json({
        error: t(req, 'passkeyRegistrationFailed')
      });
    }

    const {
      credential,
      credentialDeviceType,
      credentialBackedUp
    } = verification.registrationInfo;

    await db.query(
      `
        INSERT INTO user_passkeys (
          user_id,
          credential_id,
          credential_public_key,
          counter,
          credential_device_type,
          credential_backed_up,
          transports,
          name
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `,
      [
        req.user.id,
        credential.id,
        Buffer.from(credential.publicKey),
        credential.counter,
        credentialDeviceType,
        credentialBackedUp,
        credential.transports || [],
        cleanPasskeyName(req.body.name)
      ]
    );

    delete req.session.passkeyRegistration;

    const passkeys = await listPasskeysForUser(req.user.id);

    return res.status(201).json({
      message: t(req, 'passkeyRegistered'),
      passkeys
    });
  } catch (err) {
    delete req.session.passkeyRegistration;

    if (isUniqueViolation(err)) {
      return res.status(409).json({
        error: t(req, 'passkeyAlreadyRegistered')
      });
    }

    console.error('ADMIN PASSKEY REGISTER ERROR:', err);
    return res.status(500).json({
      error: t(req, 'internalServerError')
    });
  }
});

router.post('/admin/passkeys/authentication-options', async (req, res) => {
  try {
    if (!ensureAuthenticatedAdmin(req, res)) {
      return undefined;
    }

    const allowCredentials = await listPasskeyCredentialsForUser(req.user.id);

    if (allowCredentials.length === 0) {
      return res.status(409).json({
        error: t(req, 'passkeyNotConfigured')
      });
    }

    const options = await generateAuthenticationOptions({
      rpID: getWebAuthnRpId(req),
      allowCredentials,
      timeout: PASSKEY_AUTHENTICATION_TIMEOUT_MS,
      userVerification: 'preferred'
    });

    req.session.passkeyAuthentication = {
      challenge: options.challenge,
      userId: req.user.id,
      rpId: getWebAuthnRpId(req),
      origin: getRequestOrigin(req)
    };

    return res.status(200).json(options);
  } catch (err) {
    console.error('ADMIN PASSKEY AUTHENTICATION OPTIONS ERROR:', err);
    return res.status(500).json({
      error: t(req, 'internalServerError')
    });
  }
});

router.post('/admin/passkeys/verify', async (req, res) => {
  try {
    if (!ensureAuthenticatedAdmin(req, res)) {
      return undefined;
    }

    const authenticationState = req.session.passkeyAuthentication;

    if (!authenticationState || authenticationState.userId !== req.user.id) {
      return res.status(400).json({
        error: t(req, 'passkeyAuthenticationExpired')
      });
    }

    const assertion = req.body.assertion;

    if (!assertion || !assertion.id) {
      return res.status(400).json({
        error: t(req, 'requiredFieldsMissing')
      });
    }

    const passkeyResult = await db.query(
      `
        SELECT credential_id, credential_public_key, counter, transports
        FROM user_passkeys
        WHERE user_id = $1
          AND credential_id = $2
        LIMIT 1
      `,
      [req.user.id, assertion.id]
    );

    if (passkeyResult.rowCount === 0) {
      delete req.session.passkeyAuthentication;
      return res.status(401).json({
        error: t(req, 'passkeyAuthenticationFailed')
      });
    }

    const passkey = passkeyResult.rows[0];
    const verification = await verifyAuthenticationResponse({
      response: assertion,
      expectedChallenge: authenticationState.challenge,
      expectedOrigin: authenticationState.origin,
      expectedRPID: authenticationState.rpId,
      credential: {
        id: passkey.credential_id,
        publicKey: new Uint8Array(passkey.credential_public_key),
        counter: Number(passkey.counter || 0),
        transports: Array.isArray(passkey.transports) ? passkey.transports : undefined
      },
      requireUserVerification: false
    });

    if (!verification.verified) {
      delete req.session.passkeyAuthentication;
      return res.status(401).json({
        error: t(req, 'passkeyAuthenticationFailed')
      });
    }

    await db.query(
      `
        UPDATE user_passkeys
        SET counter = $1,
            last_used_at = NOW()
        WHERE user_id = $2
          AND credential_id = $3
      `,
      [
        verification.authenticationInfo.newCounter,
        req.user.id,
        verification.authenticationInfo.credentialID
      ]
    );

    delete req.session.passkeyAuthentication;

    return res.status(200).json({
      ok: true
    });
  } catch (err) {
    delete req.session.passkeyAuthentication;
    console.error('ADMIN PASSKEY VERIFY ERROR:', err);
    return res.status(500).json({
      error: t(req, 'internalServerError')
    });
  }
});

router.delete('/admin/passkeys/:passkeyId', async (req, res) => {
  try {
    if (!ensureAuthenticatedAdmin(req, res)) {
      return undefined;
    }

    const password = req.body.password || '';
    const user = await verifyCurrentAdminPassword(req, res, password);

    if (!user) {
      return undefined;
    }

    const passkeyId = Number(req.params.passkeyId);

    if (!Number.isInteger(passkeyId) || passkeyId <= 0) {
      return res.status(400).json({
        error: t(req, 'requiredFieldsMissing')
      });
    }

    await db.query(
      `
        DELETE FROM user_passkeys
        WHERE id = $1
          AND user_id = $2
      `,
      [passkeyId, req.user.id]
    );

    const passkeys = await listPasskeysForUser(req.user.id);

    return res.status(200).json({
      message: t(req, 'passkeyDeleted'),
      passkeys
    });
  } catch (err) {
    console.error('ADMIN PASSKEY DELETE ERROR:', err);
    return res.status(500).json({
      error: t(req, 'internalServerError')
    });
  }
});

/**
 * POST /register
 *
 * Expects:
 * {
 *   firstname,
 *   lastname,
 *   gender,
 *   email,
 *   password,
 *   password_confirmation,
 *   recaptcha_token,
 *   preferred_locale (optional),
 *   accepted_texts: [{ document_key, locale, version_id, source }]
 * }
 *
 * The email identifies the account. The national ID is no longer collected
 * (#1067): an older client that still sends it is not refused, and the value
 * is ignored.
 *
 * accepted_texts names the version of the privacy policy, the terms of use
 * and the sign-up notice that the form showed (epic #1245, #1250), each in
 * the account's locale, as GET /texts returned it. They are recorded in the
 * transaction that creates the account. A form that could not load a text
 * sends none and is refused (signUpTextsNotAccepted); a text published
 * while the form was open is refused too (signUpTextsChanged), and the form
 * shows the current one.
 */
router.post('/register', async (req, res) => {
  try {
    const fields = readNewAccountFields(req.body);
    const { firstname, lastname, gender, email, password } = fields;
    const recaptchaToken = (req.body.recaptcha_token || '').trim();
    const preferredLocale = normalizePreferredLocale((req.body.preferred_locale || '').trim() || inferPreferredLocaleFromRequest(req));

    if (!hasRequiredNewAccountFields(fields)) {
      return res.status(400).json({
        error: t(req, 'requiredFieldsMissing')
      });
    }

    const isHuman = await recaptchaService.verifyRecaptchaToken({
      token: recaptchaToken,
      remoteIp: req.ip,
      userAgent: req.get('user-agent') || ''
    });

    if (!isHuman) {
      return res.status(400).json({
        error: t(req, 'invalidRecaptcha')
      });
    }

    const refusal = newAccountFieldsRefusal(fields);
    if (refusal) {
      return res.status(400).json({
        error: t(req, NEW_ACCOUNT_REFUSALS[refusal])
      });
    }

    const acceptedTexts = readSignUpTexts(req.body.accepted_texts, preferredLocale);
    if (!acceptedTexts) {
      return res.status(400).json({
        error: t(req, 'signUpTextsNotAccepted'),
        code: 'texts_not_accepted'
      });
    }

    const existingUserResult = await db.query(
      `
        SELECT id
        FROM users
        WHERE lower(mail) = $1
        LIMIT 1
      `,
      [email]
    );

    // users_mail_lower_unique backs this check: a sign-up that commits between
    // it and the insert below makes the insert fail, answered the same way.
    if (existingUserResult.rowCount > 0) {
      return res.status(409).json(duplicateEmailResponse(req));
    }

    const passwordBcrypt = await bcrypt.hash(password, SALT_ROUNDS);

    const fullName = newAccountFullName(fields);

    let insertResult;
    let rawConfirmationToken;
    const client = await db.pool.connect();

    try {
      await client.query('BEGIN');

      insertResult = await client.query(
        `
            INSERT INTO users
            (firstname, lastname, name, sex, mail, role, preferred_locale, password_bcrypt, auth_provider, active, email_confirmed)
            VALUES
            ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, false)
            RETURNING id
        `,
        [firstname, lastname, fullName, gender, email, 'A', preferredLocale, passwordBcrypt, 'local']
      );

      for (const shown of acceptedTexts) {
        await acceptShownText(client, {
          userId: insertResult.rows[0].id,
          shown,
          context: ACCEPTANCE_CONTEXTS.signUp
        });
      }

      rawConfirmationToken = await createSingleUseTokenForEmail(email, 'account_confirmation', client);
      await client.query('COMMIT');
    } catch (txErr) {
      await client.query('ROLLBACK');

      if (txErr instanceof TextChangedError) {
        return res.status(409).json({
          error: t(req, 'signUpTextsChanged'),
          code: 'texts_changed'
        });
      }

      throw txErr;
    } finally {
      client.release();
    }

    try {
      await mailService.sendAccountConfirmationEmail({
        to: email,
        rawToken: rawConfirmationToken,
        preferredLocale
      });
    } catch (mailErr) {
      console.error('ACCOUNT CONFIRMATION EMAIL ERROR:', mailErr);

      return res.status(201).json({
        message: t(req, 'userCreatedConfirmationEmailFailed'),
        code: 'confirmation_email_failed',
        user_id: insertResult.rows[0].id
      });
    }

    return res.status(201).json({
      message: t(req, 'userCreated'),
      user_id: insertResult.rows[0].id
    });
  } catch (err) {
    // A sign-up with the same email that committed after the check above: an
    // expected outcome, answered as the check and not logged as an error.
    if (isUniqueMailViolation(err)) {
      return res.status(409).json(duplicateEmailResponse(req));
    }

    console.error('REGISTER ERROR:', err);

    return res.status(500).json({
      error: t(req, 'internalServerError')
    });
  }
});

router.get(['/confirm-account', '/confirm-account/:token'], async (req, res) => {
  try {
    const token = (req.params.token || req.query.token || '').trim();

    if (!token) {
      return res.redirect('/auth/login?confirmed=invalid');
    }

    const tokenDigest = sha256Hex(token);

    const confirmationResult = await db.query(
      `
        SELECT pr.mail, u.email_confirmed
        FROM pass_reset pr
        INNER JOIN users u ON lower(u.mail) = lower(pr.mail)
        WHERE pr.token = $1
          AND pr.token_purpose = 'account_confirmation'
          AND pr.ctime > NOW() - ($2 * INTERVAL '1 minute')
        LIMIT 1
      `,
      [tokenDigest, RESET_TOKEN_TTL_MINUTES]
    );

    if (confirmationResult.rowCount === 0) {
      return res.redirect('/auth/login?confirmed=invalid');
    }

    const confirmationRequest = confirmationResult.rows[0];
    const email = confirmationRequest.mail;

    if (confirmationRequest.email_confirmed === true) {
      return res.redirect('/auth/login?confirmed=1');
    }

    await db.query('BEGIN');

    try {
      await db.query(
        `
          UPDATE users
          SET active = true,
              email_confirmed = true
          WHERE lower(mail) = lower($1)
        `,
        [email]
      );

      await db.query('COMMIT');
    } catch (txErr) {
      await db.query('ROLLBACK');
      throw txErr;
    }

    return res.redirect('/auth/login?confirmed=1');
  } catch (err) {
    console.error('CONFIRM ACCOUNT ERROR:', err);
    return res.redirect('/auth/login?confirmed=error');
  }
});

/**
 * GET /session
 *
 * Tells the sign-in page whether the browser already has a session, and
 * where its role lands, so that a signed-in user who opens the page goes to
 * their home as a successful login does. It answers 200 either way:
 * { authenticated: false }, or { authenticated: true, role, redirectTo }.
 * redirectTo is null for a role without a home, and the page then shows the
 * form. The session policy runs before this route (the path is not public),
 * so an expired or invalidated session is answered 401 without reaching it.
 */
router.get('/session', (req, res) => {
  res.set('Cache-Control', 'no-store');

  const authenticated = Boolean(req.isAuthenticated?.() && req.user);

  if (!authenticated) {
    return res.status(200).json({ authenticated: false });
  }

  const role = String(req.user.role || '');

  return res.status(200).json({
    authenticated: true,
    role,
    redirectTo: getRoleHome(role)
  });
});

/**
 * GET /auth/session
 *
 * Used by EthicApp legacy to bootstrap or refresh its own local session.
 */
router.get('/auth/session', (req, res) => {
  if (!req.session || !req.session.user) {
    return res.status(401).json({
      error: t(req, 'unauthenticated')
    });
  }

  return res.json({
    user_id: req.session.user.id,
    role: req.session.user.role,
    provider: req.session.user.provider
  });
});

function clearAuthCookie(res) {
  res.clearCookie(process.env.SESSION_COOKIE_NAME || 'auth.sid', {
    path: '/'
  });
}

function handleLogout(req, res) {
  const finish = () => {
    clearAuthCookie(res);

    if (req.method === 'GET') {
      return res.redirect(302, '/login');
    }

    return res.json({ message: t(req, 'sessionClosed') });
  };

  if (!req.session) {
    return finish();
  }

  req.session.destroy((err) => {
    if (err) {
      console.error('LOGOUT ERROR:', err);

      if (req.method === 'GET') {
        clearAuthCookie(res);
        return res.redirect(302, '/login');
      }

      return res.status(500).json({ error: t(req, 'logoutError') });
    }

    return finish();
  });
}

/**
 * GET, POST /logout
 */
router.get('/logout', handleLogout);
router.post('/logout', handleLogout);

/**
 * Whether the request comes from a signed-in user asking for a reset of
 * their own address (epic #1503, decision of 2026-12-30; #1593): the
 * profile page's "change password", which sends no reCAPTCHA token.
 *
 * reCAPTCHA keeps automated clients from mailing reset links to anyone's
 * address. This request needs no such check: the session cookie is
 * SameSite=Lax, so another site cannot send this POST with the user's
 * session (the same reasoning as POST /users/profile in ethicapp), the
 * route's CSRF check still applies, and the link only goes to the user's
 * own mailbox.
 *
 * The session is checked as the session policy would check it (the path is
 * public, so the policy middleware does not run on it). The address is
 * compared with `req.user.email`, which passport's deserializer reads from
 * the users table on every request; the session itself stores only the
 * user id, so an address changed since the sign-in is the current one.
 * The rule holds for every role.
 *
 * @param {import('express').Request} req
 * @param {string} email the requested address, trimmed and in lower case
 */
function isSignedInUsersOwnAddress(req, email) {
  if (!hasLiveSignedInSession(req)) {
    return false;
  }

  const ownAddress = String(req.user.email || '').trim().toLowerCase();
  return ownAddress !== '' && ownAddress === email;
}

/**
 * POST /forgot
 *
 * Expects:
 * {
 *   email,
 *   recaptcha_token   (not needed for a signed-in user's own address)
 * }
 *
 * Stores a reset token digest in pass_reset and then sends an email with
 * the reset link. The answer is the same whether the address has an
 * account or not.
 */
router.post('/forgot', async (req, res) => {
  try {
    const email = (req.body.email || '').trim().toLowerCase();
    const recaptchaToken = (req.body.recaptcha_token || '').trim();
    const preferredLocale = inferPreferredLocaleFromRequest(req);

    if (!email) {
      return res.status(400).json({
        error: t(req, 'emailRequired')
      });
    }

    if (!isSignedInUsersOwnAddress(req, email)) {
      const isHuman = await recaptchaService.verifyRecaptchaToken({
        token: recaptchaToken,
        remoteIp: req.ip,
        userAgent: req.get('user-agent') || ''
      });

      if (!isHuman) {
        return res.status(400).json({
          error: t(req, 'invalidRecaptcha')
        });
      }
    }

    const userResult = await db.query(
      `
        SELECT id, mail, active, email_confirmed
        FROM users
        WHERE lower(mail) = $1
          AND (active = true OR email_confirmed = false)
        LIMIT 1
      `,
      [email]
    );

    // Always return the same message to avoid account enumeration.
    const genericResponse = {
      message: t(req, 'forgotSuccess')
    };

    if (userResult.rowCount === 0) {
      return res.json(genericResponse);
    }

    const user = userResult.rows[0];
    await db.query('BEGIN');

    let rawToken;

    try {
      rawToken = await createSingleUseTokenForEmail(user.mail, 'password_reset');
      await db.query('COMMIT');
    } catch (txErr) {
      await db.query('ROLLBACK');
      throw txErr;
    }

    await mailService.sendPasswordResetEmail({
      to: user.mail,
      rawToken,
      preferredLocale
    });

    return res.json(genericResponse);
  } catch (err) {
    console.error('FORGOT PASSWORD ERROR:', err);
    return res.status(500).json({
      error: t(req, 'internalServerError')
    });
  }
});

/**
 * POST /reset-password
 *
 * Expects:
 * {
 *   token,
 *   password,
 *   password_confirmation
 * }
 */
router.post('/reset-password', async (req, res) => {
  try {
    const token = (req.body.token || '').trim();
    const password = req.body.password || '';
    const passwordConfirmation = req.body.password_confirmation || '';

    if (!token || !password || !passwordConfirmation) {
      return res.status(400).json({
        error: t(req, 'requiredFieldsMissing')
      });
    }

    if (password !== passwordConfirmation) {
      return res.status(400).json({
        error: t(req, 'passwordsDoNotMatch')
      });
    }

    if (!isStrongPassword(password)) {
      return res.status(400).json({
        error: t(req, 'weakPassword')
      });
    }

    const tokenDigest = sha256Hex(token);

    // Checked before hashing, then again under the account lock
    // (services/password-reset.service.js).
    const tokenMail = await passwordResetService.findValidTokenMail({
      tokenDigest,
      ttlMinutes: RESET_TOKEN_TTL_MINUTES
    });

    if (!tokenMail) {
      return res.status(400).json({
        error: t(req, 'invalidOrExpiredToken')
      });
    }

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const refusal = await passwordResetService.resetPassword({
      tokenDigest,
      ttlMinutes: RESET_TOKEN_TTL_MINUTES,
      passwordHash
    });

    if (refusal) {
      return res.status(400).json({
        error: t(req, 'invalidOrExpiredToken')
      });
    }

    return res.json({
      message: t(req, 'passwordUpdated')
    });
  } catch (err) {
    console.error('RESET PASSWORD ERROR:', err);
    return res.status(500).json({
      error: t(req, 'internalServerError')
    });
  }
});

export default router;
