import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { fileURLToPath } from 'node:url';
import { createAuth } from './auth.js';
import * as bookings from './bookings.js';
import { HttpError } from './errors.js';
import { parseBooking, parseId, parseLogIn, parseRange, parseSignUp } from './validate.js';

export function createApp(pool, { isProduction = false, authLimit = 20 } = {}) {
  const app = express();
  const auth = createAuth(pool, { secureCookie: isProduction });

  app.disable('x-powered-by');
  // Hosting services put one proxy in front of the app. Trusting exactly one
  // gives the rate limiter the visitor's real address.
  if (isProduction) app.set('trust proxy', 1);
  app.use(express.json({ limit: '10kb' }));
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

  const limitAuth = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: authLimit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many attempts. Try again in 15 minutes.' },
  });

  // Express 5 passes errors from async handlers to the error handler below.
  app.post('/api/signup', limitAuth, async (req, res) => {
    res.status(201).json(await auth.signUp(res, parseSignUp(req.body)));
  });
  app.post('/api/login', limitAuth, async (req, res) => {
    res.json(await auth.logIn(res, parseLogIn(req.body)));
  });
  app.post('/api/logout', async (req, res) => {
    await auth.logOut(req, res);
    res.status(204).end();
  });
  app.get('/api/me', auth.requireUser, (req, res) => res.json(req.user));

  app.get('/api/rooms', async (req, res) => {
    res.json(await bookings.listRooms(pool));
  });
  app.get('/api/rooms/:id/busy', async (req, res) => {
    const roomId = parseId(req.params.id, 'Room');
    res.json(await bookings.listBusyTimes(pool, roomId, parseRange(req.query)));
  });

  app.get('/api/bookings', auth.requireUser, async (req, res) => {
    res.json(await bookings.listMyBookings(pool, req.user.id));
  });
  app.post('/api/bookings', auth.requireUser, async (req, res) => {
    res.status(201).json(await bookings.createBooking(pool, req.user.id, parseBooking(req.body)));
  });
  app.delete('/api/bookings/:id', auth.requireUser, async (req, res) => {
    await bookings.cancelBooking(pool, req.user.id, parseId(req.params.id, 'Booking'));
    res.status(204).end();
  });

  app.use('/api', () => {
    throw new HttpError(404, 'Not found');
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Body is not valid JSON' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Body is too large' });
    console.error(error); // details go to the log, never to the user
    res.status(500).json({ error: 'Something went wrong' });
  });

  return app;
}
