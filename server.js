import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, sep } from 'node:path';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf', '.zip': 'application/zip', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.txt': 'text/plain; charset=utf-8' };

// Serves the page on this computer only. Actions need a key that never leaves the opened tab, so other sites cannot use them.
export function serve({ out, port = 4729, actions }) {
  const key = randomBytes(24).toString('hex'), root = realpathSync(out) + sep;
  const allowed = p => p === 'index.html' || /^(img|slides|share|audio)\//.test(p) && !/[\\\0:]/.test(p) && p.split('/').every(part => part && !part.startsWith('.'));
  const server = createServer(async (req, res) => {
    const { port: own } = server.address(), send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    for (const [k, v] of Object.entries({ 'cache-control': 'no-store', 'cross-origin-resource-policy': 'same-origin', 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })) res.setHeader(k, v);
    if (![`127.0.0.1:${own}`, `localhost:${own}`].includes(req.headers.host)) return send(403, { error: 'Wrong host' });
    let path;
    try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1) || 'index.html'; } catch { return send(400, { error: 'Bad address' }); }
    if (path.startsWith('api/')) {
      const given = Buffer.from(String(req.headers['x-shipyear'] ?? '')), real = Buffer.from(key);
      if (given.length !== real.length || !timingSafeEqual(given, real)) return send(403, { error: 'Wrong key' });
      const action = actions[`${req.method} ${path.slice(4)}`];
      if (!action) return send(404, { error: 'Not found' });
      try {
        let body = '';
        for await (const chunk of req) if ((body += chunk).length > 2e6) return send(413, { error: 'Too large' });
        return send(200, await action(body ? JSON.parse(body) : undefined) ?? {});
      } catch (e) { return send(400, { error: e.message }); }
    }
    const file = join(out, path);
    if (req.method !== 'GET' || !allowed(path) || !existsSync(file) || !realpathSync(file).startsWith(root) || !statSync(file).isFile()) return send(404, { error: 'Not found' });
    res.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'content-length': statSync(file).size });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => {
    const ready = () => resolve({ server, key, url: `http://127.0.0.1:${server.address().port}/#key=${key}` });
    server.once('error', e => e.code === 'EADDRINUSE' && port ? server.listen(0, '127.0.0.1', ready) : reject(e));
    server.listen(port, '127.0.0.1', ready);
  });
}
