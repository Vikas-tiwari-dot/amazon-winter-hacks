import { Router } from 'express';

const router = Router();

router.get('/', (req, res) => {
  res.json({
    success: true,
    data: {
      status: 'ok',
      service: 'sarathi-voice-server',
      uptimeSeconds: Math.round(process.uptime()),
      time: new Date().toISOString(),
    },
    error: null,
  });
});

export default router;
