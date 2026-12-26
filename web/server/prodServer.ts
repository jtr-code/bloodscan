import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { cleanupStaleTempDirs } from './githubScan';
import {
  applySecurityHeaders,
  buildEnvApiOptions,
  createApiHandlers,
} from './bloodPlugin';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function serveStaticFile(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  distDir: string,
  pathname: string,
): void {
  const isHttps = req.headers['x-forwarded-proto'] === 'https';
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolved = path.resolve(distDir, rel);

  if (!resolved.startsWith(distDir + path.sep) && resolved !== path.join(distDir, 'index.html')) {
    res.statusCode = 403;
    applySecurityHeaders(res, { isHttps });
    res.end('Forbidden');
    return;
  }

  let target = resolved;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(distDir, 'index.html');
  }
  if (!fs.existsSync(target)) {
    res.statusCode = 404;
    applySecurityHeaders(res, { isHttps });
    res.end('Build not found. Run `npm run build` in web/.');
    return;
  }

  const ext = path.extname(target).toLowerCase();
  const isHtml = ext === '.html';
  applySecurityHeaders(res, { isHttps, isHtml });
  res.setHeader('Content-Type', MIME_TYPES[ext] ?? 'application/octet-stream');
  res.setHeader(
    'Cache-Control',
    pathname.startsWith('/assets/') || pathname.startsWith('/fonts/')
      ? 'public, max-age=31536000, immutable'
      : 'no-cache',
  );
  res.statusCode = 200;
  fs.createReadStream(target).pipe(res);
}

const webRoot = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(webRoot, '..');
const distDir = path.join(webRoot, 'dist');

const handlers = createApiHandlers(
  buildEnvApiOptions({ repoRoot, enableLocalDefault: false }),
);

cleanupStaleTempDirs();

const server = http.createServer((req, res) => {
  let pathname: string;
  try {
    pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  } catch {
    res.statusCode = 400;
    applySecurityHeaders(res, { isHttps: req.headers['x-forwarded-proto'] === 'https' });
    res.end('Bad Request');
    return;
  }

  if (pathname === '/api/health') return handlers.handleHealth(req, res);
  if (pathname === '/api/config') return handlers.handleConfig(req, res);
  if (pathname === '/api/scan-github') {
    void handlers.handleGithubScan(req, res);
    return;
  }
  if (pathname === '/api/scan') {
    void handlers.handleScan(req, res);
    return;
  }
  if (pathname === '/api/checkout/session') {
    void handlers.handleCheckoutSession(req, res);
    return;
  }
  if (pathname === '/api/checkout') {
    void handlers.handleCheckout(req, res);
    return;
  }
  if (pathname === '/api/stripe/webhook') {
    void handlers.handleStripeWebhook(req, res);
    return;
  }
  if (pathname === '/api/license/verify') {
    void handlers.handleVerifyLicense(req, res);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    applySecurityHeaders(res, { isHttps: req.headers['x-forwarded-proto'] === 'https' });
    res.end('Method Not Allowed');
    return;
  }

  serveStaticFile(req, res, distDir, pathname);
});

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? '0.0.0.0';

server.listen(port, host, () => {
  console.info(
    JSON.stringify({
      level: 'info',
      event: 'bloodscan_prod_server_listening',
      host,
      port,
      ts: new Date().toISOString(),
    }),
  );
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
  });
}
