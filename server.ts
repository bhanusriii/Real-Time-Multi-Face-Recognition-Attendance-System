import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { apiRouter } from './src/server/routes.ts';
import { serverFaceEngine } from './src/server/serverFaceEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = parseInt(process.env.PORT || '3000', 10);
  const distPath = path.resolve(__dirname, 'dist');
  const hasDistBuild = fs.existsSync(path.join(distPath, 'index.html'));
  const isDevMode = process.argv.includes('--dev') || process.env.npm_lifecycle_event === 'dev';
  const useViteDevMiddleware = isDevMode || (!hasDistBuild && process.env.NODE_ENV !== 'production');

  // Load lightweight JSON configs/reports immediately; defer heavy WASM model load until after listening
  serverFaceEngine.loadSavedArtifacts();

  app.set('trust proxy', 1);

  // Fast health check endpoints for Cloud Run startup & readiness probes
  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok' });
  });
  app.get('/healthz', (_req: Request, res: Response) => {
    res.status(200).send('ok');
  });

  // Standard security headers (preserving iframe embedding for AI Studio preview)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Support JSON and urlencoded payloads
  app.use(express.json({ limit: '25mb' }));
  app.use(express.urlencoded({ extended: true, limit: '25mb' }));

  // Mount API Router under /api
  app.use('/api', apiRouter);

  // Ensure unmatched /api/* routes ALWAYS return JSON (never fall through to SPA index.html)
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Requested API endpoint does not exist' });
  });

  // Serve static models folder directly
  app.use('/models', express.static(path.resolve(__dirname, 'public/models')));

  if (useViteDevMiddleware) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  // Global JSON error handler so Express never emits HTML stack traces for /api requests
  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api')) {
      const status = err.type === 'entity.too.large' ? 400 : 500;
      const message =
        err.type === 'entity.too.large'
          ? 'Uploaded image payload is too large. Please upload an image under 15 MB.'
          : err.message || 'Internal server error';
      return res.status(status).json({ error: message });
    }
    return next(err);
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[LBRCE Attendance System] Server running on http://0.0.0.0:${PORT} (mode=${useViteDevMiddleware ? 'vite-dev' : 'production-static'})`
    );
    setTimeout(() => {
      serverFaceEngine.warmupModelOnce().catch(err => {
        console.warn('[ServerFaceEngine] Deferred WASM warmup:', err?.message || err);
      });
    }, 1000);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
