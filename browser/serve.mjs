/**
 * A static server for the distribution, and the host pages that embed it.
 *
 * The tests drive what ships rather than what `ng serve` assembles, because the
 * two differ in exactly the ways that have broken this component: a bundle that
 * requests an asset the package does not carry, an element that registers only as
 * a side effect of bootstrapping an application, styles that live in the document
 * head instead of the shadow root. None of those are visible to the dev server.
 *
 * Hand-written rather than a dependency, because thirty lines that serve two
 * directories are cheaper to keep than a package to audit.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUNDLE = fileURLToPath(new URL('../dist-bundle/', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const DESIGN_TOKENS = fileURLToPath(
  new URL('../node_modules/@org.metadatacenter/cedar-design-tokens/dist/custom-properties.css', import.meta.url),
);

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

// Cache static bytes for the lifetime of this test-server process (restarted fresh each run).
const cache = new Map();

async function loadCached(key, reader) {
  let entry = cache.get(key);
  if (!entry) {
    entry = await reader();
    cache.set(key, entry);
  }
  return entry;
}

createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
  const file = path === '/' ? 'host.html' : path.replace(/^\/+/, '');

  if (file === 'design-tokens.css') {
    const body = await loadCached('design-tokens.css', () => readFile(DESIGN_TOKENS));
    response.writeHead(200, { 'Content-Type': types['.css'], 'Cache-Control': 'no-store' });
    response.end(body);
    return;
  }

  if (file === '__sibling/cef.js' && process.env.CEF_BUNDLE) {
    const body = await loadCached('__sibling/cef.js', () => readFile(process.env.CEF_BUNDLE));
    response.writeHead(200, { 'Content-Type': types['.js'], 'Cache-Control': 'no-store' });
    response.end(body);
    return;
  }

  if (file === '__sibling/picker.js' && process.env.PICKER_BUNDLE) {
    const body = await loadCached('__sibling/picker.js', () => readFile(process.env.PICKER_BUNDLE));
    response.writeHead(200, { 'Content-Type': types['.js'], 'Cache-Control': 'no-store' });
    response.end(body);
    return;
  }

  // Fixtures first, then the distribution, so a host page can sit beside the
  // bundle it loads without either directory being copied into the other.
  const hit = await loadCached(file, async () => {
    for (const root of [FIXTURES, BUNDLE]) {
      try {
        const body = await readFile(join(root, file));
        return {
          body,
          type: types[extname(file)] ?? 'application/octet-stream',
        };
      } catch {
        /* try the next root */
      }
    }
    return null;
  });

  if (hit) {
    response.writeHead(200, {
      'Content-Type': hit.type,
      // No caching: a run straight after a rebuild must not be served the previous build.
      'Cache-Control': 'no-store',
    });
    response.end(hit.body);
    return;
  }
  response.writeHead(404).end('not found');
}).listen(Number(process.env.PORT ?? 4598));
