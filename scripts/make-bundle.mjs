/**
 * Build `dist-bundle/cedar-embeddable-designer.js` — the single file an embedder
 * downloads — and a manifest recording what went into it. The host-fonts build
 * becomes `cedar-embeddable-designer.host-fonts.js` beside it, with a manifest of
 * its own, for a host that registers the CEDAR fonts for its whole page.
 *
 * The manifest exists so the size gate and the packaging step can check the copy
 * they are looking at without re-deriving it, and so a staged package can be
 * verified byte for byte against the bundle that was tested.
 *
 * Usable as a module: `produceBundle()` returns the bytes and the manifest
 * without writing, so the packaging step is testable against a synthetic build.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { DEFAULT_DIST, HOST_FONTS_DIST, ROOT, resolveBuildOutput } from './build-output.mjs';

import { provenanceFile, verifyProvenance } from './build-provenance.mjs';

export const OUT_DIR = join(ROOT, 'dist-bundle');
export const OUT = join(OUT_DIR, 'cedar-embeddable-designer.js');
export const MANIFEST = join(OUT_DIR, 'bundle-manifest.json');
export const HOST_FONTS_OUT = join(OUT_DIR, 'cedar-embeddable-designer.host-fonts.js');
export const HOST_FONTS_MANIFEST = join(OUT_DIR, 'bundle-manifest.host-fonts.json');

/** Each bundle the package ships, with the build it is made from. */
export const VARIANTS = [
  { label: 'standalone', dist: DEFAULT_DIST, out: OUT, manifest: MANIFEST },
  { label: 'host fonts', dist: HOST_FONTS_DIST, out: HOST_FONTS_OUT, manifest: HOST_FONTS_MANIFEST },
];

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Shorter component styles cost less where they are than a binding and its references would. */
const SHORTEST_COLLECTED_STYLE = 200;

/**
 * Store every component stylesheet once, side by side, at the start of the script.
 *
 * Angular emits each component's styles beside its code, and the components share many rules.
 * Those repetitions lie further apart than gzip's 32 KiB window, so gzip cannot use them.
 * Each component keeps its own ordered array holding the same strings, with Angular's scoping
 * placeholders, so nothing the browser receives changes. This runs after minification, which
 * would otherwise move a stylesheet used once back to its component.
 */
async function collectComponentStyles(script) {
  const { default: ts } = await import('typescript');
  const file = ts.createSourceFile('bundle.js', script, ts.ScriptTarget.Latest);
  const styles = [];
  function visit(node) {
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(file) === 'styles' &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      for (const style of node.initializer.elements) {
        if (ts.isStringLiteralLike(style) && style.text.length >= SHORTEST_COLLECTED_STYLE) styles.push(style);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  if (!styles.length) return script;

  let prefix = '__cedStyle';
  while (script.includes(prefix)) prefix += '_';
  const names = new Map();
  for (const style of styles) {
    const literal = style.getText(file);
    if (!names.has(literal)) names.set(literal, prefix + names.size);
  }
  // Keep directive prologues (in particular "use strict") at the start of the script. The block
  // keeps the bindings out of the host page's global scope.
  const start = file.statements
    .find((node) => !ts.isExpressionStatement(node) || !ts.isStringLiteral(node.expression))
    .getStart(file);
  // In the order of their text, stylesheets that open with the same rules stand together, which
  // brings more of the repetitions within gzip's reach.
  const declarations = [...names]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([literal, name]) => `${name}=${literal}`)
    .join(',');
  const parts = [script.slice(0, start), `{const ${declarations};`];
  let cursor = start;
  for (const style of styles) {
    parts.push(script.slice(cursor, style.getStart(file)), names.get(style.getText(file)));
    cursor = style.end;
  }
  return `${parts.join('')}${script.slice(cursor)}}`;
}

/**
 * Flatten one ES module and its chunks into a classic script.
 *
 * `iife` matters: the file is loaded with a plain `<script>` by embedders who
 * are not obliged to use `type="module"`, and a top-level `import` would fail
 * there.
 */
async function flatten({ path, role }) {
  const esbuild = await import('esbuild');
  const { minify } = await import('terser');
  const result = await esbuild.build({
    entryPoints: [path],
    bundle: true,
    format: 'iife',
    write: false,
    logLevel: 'silent',
    platform: 'browser',
  });
  // Terser compresses the final script about 12 KB smaller than esbuild does. Property names stay
  // intact for the public element API. ASCII output reads the same on a host page that does not
  // declare UTF-8.
  const { code } = await minify(result.outputFiles[0].text, {
    ecma: 2020,
    compress: { passes: 2 },
    format: { ascii_only: true },
  });
  return Buffer.from(`${role === 'entry' ? await collectComponentStyles(code) : code}\n`);
}

export async function produceBundle(dist = DEFAULT_DIST) {
  const { inputs } = resolveBuildOutput(dist);

  const parts = [];
  for (const input of inputs) {
    parts.push(await flatten(input));
  }
  const bundle = Buffer.concat(parts);

  return {
    bundle,
    /*
     * No timestamp. A build time here would make the manifest differ on every
     * rebuild even when the bundle was byte-identical, so a staged copy could
     * never be verified by comparison. The freshness guard uses content fingerprints instead.
     */
    manifest: {
      bytes: bundle.length,
      sha256: sha256(bundle),
      inputs: inputs.map((input) => relative(ROOT, input.path)),
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const variant of VARIANTS) {
    const provenance = JSON.parse(readFileSync(provenanceFile(variant.dist), 'utf8'));
    verifyProvenance(provenance, ROOT, variant.dist);
    const { bundle, manifest } = await produceBundle(variant.dist);
    manifest.provenance = provenance;
    mkdirSync(dirname(variant.out), { recursive: true });
    writeFileSync(variant.out, bundle);
    writeFileSync(variant.manifest, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(
      `  bundle: ${variant.label} ${manifest.bytes.toLocaleString('en-US')} bytes (${manifest.sha256.slice(0, 12)}…)`,
    );
  }
}

export const readManifest = (manifest = MANIFEST) => JSON.parse(readFileSync(manifest, 'utf8'));
