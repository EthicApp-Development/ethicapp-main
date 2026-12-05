import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import passport from 'passport';
import passportLocal from 'passport-local';

import userService from './services/user.service.js';
import { createSessionStore } from './services/session-store.service.js';
import { csrfProtection } from './middleware/csrfProtection.js';
import {
  createSessionPolicyMiddleware,
  getDefaultAuthSessionMaxAgeMs
} from './middleware/sessionPolicy.js';

import viewRoutes from './routes/view.routes.js';
import authRoutes from './routes/auth.routes.js';
import adminUserAccountRoutes from './routes/admin-user-account.routes.js';
import adminUserPasswordRoutes from './routes/admin-user-password.routes.js';
import institutionTextsRoutes from './routes/institution-texts.routes.js';

const app = express();
const { Strategy: LocalStrategy } = passportLocal;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// --------------------------------------------------
// Basic Express setup
// --------------------------------------------------
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('email template engine', 'ejs');
app.set('email templates path', path.join(__dirname, 'views', 'emails'));

// --------------------------------------------------
// Parsers
// --------------------------------------------------
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// --------------------------------------------------
// Static assets
// --------------------------------------------------
app.use(
  '/auth-assets',
  express.static(path.join(__dirname, 'public', 'app', 'assets'))
);

app.use(express.static(path.join(__dirname, 'public', 'app')));

// --------------------------------------------------
// Session
// --------------------------------------------------
app.use(
  session({
    store: createSessionStore(),
    name: process.env.SESSION_COOKIE_NAME || 'auth.sid',
    secret: process.env.AUTH_SESSION_SECRET || process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    rolling: false,
    cookie: {
      httpOnly: true,
      secure: process.env.SESSION_COOKIE_SECURE
        ? process.env.SESSION_COOKIE_SECURE === 'true'
        : process.env.NODE_ENV === 'production',
      sameSite: process.env.SESSION_COOKIE_SAMESITE || 'lax',
      maxAge: getDefaultAuthSessionMaxAgeMs()
    }
  })
);

// --------------------------------------------------
// Passport
// --------------------------------------------------
app.use(passport.initialize());
app.use(passport.session());
app.use(createSessionPolicyMiddleware());

passport.use(
  new LocalStrategy(
    {
      usernameField: 'username',
      passwordField: 'password'
    },
    async function verify(username, password, done) {
      try {
        const user = await userService.authenticateLocal(username, password);

        if (!user) {
          return done(null, false, {
            message: 'Credenciales inválidas.'
          });
        }

        if (!user.is_active) {
          return done(null, false, {
            message: 'La cuenta no está activa.'
          });
        }

        return done(null, user);
      } catch (error) {
        return done(error);
      }
    }
  )
);

passport.serializeUser(function serializeUser(user, done) {
  done(null, user.id);
});

passport.deserializeUser(async function deserializeUser(id, done) {
  try {
    const user = await userService.findById(id);

    if (!user || !user.isActive) {
      return done(null, false);
    }

    return done(null, user);
  } catch (error) {
    return done(error);
  }
});

// --------------------------------------------------
// Expose auth state to views
// --------------------------------------------------
app.use(function exposeAuthState(req, res, next) {
  res.locals.currentUser = req.user || null;
  res.locals.isAuthenticated = !!req.user;
  next();
});

// --------------------------------------------------
// Routes
// --------------------------------------------------
app.use('/', viewRoutes);
app.use('/api/auth', csrfProtection);
app.use('/api/auth', authRoutes);
app.use('/api/auth', adminUserAccountRoutes);
app.use('/api/auth', adminUserPasswordRoutes);
app.use('/api/auth', institutionTextsRoutes);

// --------------------------------------------------
// Health check
// --------------------------------------------------
app.get('/health', function healthHandler(req, res) {
  res.status(200).json({ ok: true });
});

// --------------------------------------------------
// Session check for nginx auth_request
// --------------------------------------------------
app.get('/auth/session/check', function sessionCheckHandler(req, res) {
  if (!req.isAuthenticated || !req.isAuthenticated()) {
    return res.status(401).end();
  }

  res.set('X-User-Id', String(req.user.id));
  res.set('X-User-Role', String(req.user.role || 'user'));
  res.set('X-User-Email', String(req.user.email || ''));

  return res.status(200).end();
});

// --------------------------------------------------
// 404
// --------------------------------------------------
app.use(function notFoundHandler(req, res) {
  if (req.path.startsWith('/auth/') || req.path === '/login' || req.path === '/register' || req.path === '/forgot' || req.path === '/reset-password') {
    return res.status(404).send('Not found');
  }

  return res.status(404).send('Not found');
});

// --------------------------------------------------
// Error handler
// --------------------------------------------------
app.use(function errorHandler(err, req, res, next) {
  console.error(err);

  if (res.headersSent) {
    return next(err);
  }

  return res.status(500).json({
    error: 'Internal server error'
  });
});


export default app;
