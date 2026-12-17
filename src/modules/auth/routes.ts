import { Router } from 'express';
import { z } from 'zod';
import { ctxOf } from '../../lib/context.js';
import { authenticate } from '../../middleware/auth.js';
import * as svc from './service.js';

const meta = (req: { ip?: string; headers: Record<string, unknown> }) => ({ ip: req.ip, userAgent: String(req.headers['user-agent'] ?? '') });
const refreshSchema = z.object({ refreshToken: z.string().min(10) });

export const authRouter = Router();

authRouter.post('/login', async (req, res) => {
  res.json({ data: await svc.login(svc.loginSchema.parse(req.body), meta(req)) });
});
authRouter.post('/refresh', async (req, res) => {
  res.json({ data: await svc.refresh(refreshSchema.parse(req.body).refreshToken, meta(req)) });
});
authRouter.post('/logout', async (req, res) => {
  await svc.logout(refreshSchema.parse(req.body).refreshToken);
  res.status(204).end();
});
authRouter.post('/select-office', authenticate({ allowNoOffice: true }), async (req, res) => {
  const { officeId } = z.object({ officeId: z.coerce.number().int().positive() }).parse(req.body);
  res.json({ data: await svc.selectOffice(ctxOf(req), officeId, meta(req)) });
});
authRouter.get('/me', authenticate(), async (req, res) => {
  res.json({ data: await svc.me(ctxOf(req)) });
});
authRouter.get('/offices', authenticate({ allowNoOffice: true }), async (req, res) => {
  res.json({ data: await svc.myOffices(ctxOf(req)) });
});
authRouter.get('/menu', authenticate(), async (req, res) => {
  res.json({ data: await svc.menu(ctxOf(req)) });
});
authRouter.post('/change-password', authenticate(), async (req, res) => {
  await svc.changePassword(ctxOf(req), svc.changePasswordSchema.parse(req.body));
  res.status(204).end();
});
