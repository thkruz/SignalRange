// Static server for the probes. `--isolated` adds the cross-origin isolation headers. Results are POSTed to /result?name=.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' };
export function serve(port, isolated, outDir) {
  mkdirSync(outDir, { recursive: true });
  const srv = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const iso = isolated ? { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } : {};
    if (req.method === 'POST' && url.pathname === '/result') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        writeFileSync(join(outDir, `${(url.searchParams.get('name') ?? 'result').replace(/[^a-z0-9-]/giu, '')}.json`), Buffer.concat(chunks));
        res.writeHead(204, iso).end();
      });
      return;
    }
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!/^(dist\/)?[a-z-]+\.(html|js|wasm)$/u.test(name)) return res.writeHead(404).end();
    try {
      res.writeHead(200, { 'Content-Type': TYPES[extname(name)], 'Cache-Control': 'no-store', ...iso }).end(readFileSync(join(here, name)));
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r(srv)));
}
