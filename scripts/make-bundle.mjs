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

/**
 * Angular emits a fresh copy of each shared stylesheet in every component that
 * uses it. These copies can be further apart than gzip's 32 KiB window. Share
 * only identical string literals, keeping each component's own ordered array
 * and Angular's scoping placeholders. esbuild keeps the bindings in the IIFE.
 */
async function shareComponentStyles(source) {
  const { default: ts } = await import('typescript');
  const file = ts.createSourceFile('main.js', source, ts.ScriptTarget.Latest);
  const occurrences = new Map();
  function visit(node) {
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(file) === 'styles' &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      for (const style of node.initializer.elements) {
        if (!ts.isStringLiteralLike(style) || style.text.length < 1024) continue;
        const literal = style.getText(file);
        if (!occurrences.has(literal)) occurrences.set(literal, []);
        occurrences.get(literal).push(style);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);

  let prefix = '__cedStyle';
  while (source.includes(prefix)) prefix += '_';
  const declarations = [];
  const edits = [];
  for (const [literal, nodes] of occurrences) {
    if (nodes.length < 2) continue;
    const name = prefix + declarations.length;
    declarations.push(`const ${name}=${literal};`);
    for (const node of nodes) edits.push({ start: node.getStart(file), end: node.end, name });
  }
  if (!edits.length) return source;
  // Keep directive prologues (in particular "use strict") at the start.
  const start = file.statements
    .find((node) => !ts.isExpressionStatement(node) || !ts.isStringLiteral(node.expression))
    .getStart(file);
  const parts = [source.slice(0, start), ...declarations];
  let cursor = start;
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    parts.push(source.slice(cursor, edit.start), edit.name);
    cursor = edit.end;
  }
  return parts.join('') + source.slice(cursor);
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
  const input =
    role === 'entry'
      ? {
          stdin: {
            contents: await shareComponentStyles(readFileSync(path, 'utf8')),
            sourcefile: path,
            resolveDir: dirname(path),
          },
        }
      : { entryPoints: [path] };
  const result = await esbuild.build({
    ...input,
    bundle: true,
    format: 'iife',
    // Minify the final IIFE, including the bindings generated when flattening
    // Angular's chunks. Leave property names intact for the public element API.
    minify: true,
    write: false,
    logLevel: 'silent',
    platform: 'browser',
  });
  return Buffer.from(result.outputFiles[0].contents);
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
