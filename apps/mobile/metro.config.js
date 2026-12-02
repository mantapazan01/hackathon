/**
 * Metro: стандартная конфигурация Expo + прокси к шлюзу и банку для режима туннеля (pnpm dev:tunnel).
 * Через туннель телефону виден только порт Metro, поэтому:
 *   /__gw/healthz, /__gw/v1/…                       → шлюз 127.0.0.1:4020 (только API приложения, без /__admin пульта)
 *   POST /__bankd/__demo/clients/{id}/signing-keys   → mock-банк 127.0.0.1:4010 (регистрация ключа устройства, tz/09 §2)
 * В режиме LAN приложение ходит к шлюзу напрямую (http://<Mac>:4020), прокси не используется.
 */
const http = require('node:http');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const GW_PORT = Number(process.env.GATEWAY_PORT || 4020);
const BANK_PORT = Number(process.env.BANK_PORT || 4010);

function route(req) {
  const url = req.url || '';
  if (url.startsWith('/__gw/')) {
    const path = url.slice('/__gw'.length);
    if (path === '/healthz' || path.startsWith('/v1/')) return { port: GW_PORT, path };
    return null;
  }
  if (url.startsWith('/__bankd/')) {
    const path = url.slice('/__bankd'.length);
    if (req.method === 'POST' && /^\/__demo\/clients\/[\w-]+\/signing-keys$/.test(path)) return { port: BANK_PORT, path };
    return null;
  }
  return undefined;
}

function proxy(req, res, target) {
  const headers = { ...req.headers, host: `127.0.0.1:${target.port}` };
  delete headers['accept-encoding']; // поток событий (SSE) — без сжатия и буферизации
  const up = http.request({ host: '127.0.0.1', port: target.port, method: req.method, path: target.path, headers }, (r) => {
    res.writeHead(r.statusCode || 502, { ...r.headers, 'x-accel-buffering': 'no', 'cache-control': r.headers['cache-control'] || 'no-cache' });
    r.pipe(res);
  });
  up.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end('{"error":"stand_down"}');
  });
  res.on('close', () => up.destroy());
  req.pipe(up);
}

const prevEnhance = config.server && config.server.enhanceMiddleware;
config.server = {
  ...config.server,
  enhanceMiddleware: (middleware, server) => {
    const next = prevEnhance ? prevEnhance(middleware, server) : middleware;
    return (req, res, done) => {
      const target = route(req);
      if (target === undefined) return next(req, res, done);
      if (target === null) {
        res.writeHead(404, { 'content-type': 'application/json' });
        return res.end('{"error":"not_found"}');
      }
      return proxy(req, res, target);
    };
  },
};

module.exports = config;
