/**
 * The publish channel is derived from the version, so it cannot be lost by
 * forgetting a flag at the command line. That derivation is the thing worth a
 * test: getting it wrong publishes a development snapshot to public npmjs, which
 * is not an action anyone can take back.
 */
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { produceBundle } from './make-bundle.mjs';
import { assertHostFontsBundle, assertNoEmbeddedPackageMetadata, packageMetadata } from './npm-package.mjs';

/** Bundle `main.js` and whatever it imports as a build would, and run the result as a host page does. */
async function runBundle(t, files) {
  const dist = mkdtempSync(join(tmpdir(), 'ced-bundle-'));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dist, name), text);
  const code = (await produceBundle(dist)).bundle.toString();
  const context = {};
  runInNewContext(code, context);
  return { code, context };
}

test('bundling shares repeated CSS without changing style values, order or array ownership', async (t) => {
  const css = '.shared[_ngcontent-%COMP%]{content:"example"}'.repeat(30);
  const literal = JSON.stringify(css);
  const { code, context } = await runBundle(t, {
    'chunk.js': 'export const extra = ".extra{}";',
    'main.js': `
    "use strict";
    import { extra } from './chunk.js';
    const __cedStyle0 = ".local{}";
    globalThis.first = { styles: [${literal}, __cedStyle0] };
    globalThis.second = { styles: [extra, ${literal}] };
    globalThis.third = { styles: [${literal}, __cedStyle0] };
  `,
  });
  assert.equal(code.split('.shared[').length - 1, 30);
  assert.deepEqual([...context.first.styles], [css, '.local{}']);
  assert.deepEqual([...context.second.styles], ['.extra{}', css]);
  assert.deepEqual([...context.third.styles], [css, '.local{}']);
  assert.notEqual(context.first.styles, context.third.styles);
  assert.deepEqual(Object.keys(context).sort(), ['first', 'second', 'third']);
});

test('bundling stores every component stylesheet side by side, whatever separates the components', async (t) => {
  const shared = '.row[_ngcontent-%COMP%]{display:flex}'.repeat(20);
  const [one, two] = ['.one{}', '.two{}'].map((own) => shared + own);
  const { code, context } = await runBundle(t, {
    'main.js': `
    globalThis.one = { styles: [${JSON.stringify(one)}] };
    globalThis.between = ${JSON.stringify('x'.repeat(40_000))};
    globalThis.two = { styles: [${JSON.stringify(two)}] };
  `,
  });
  const gap = code.indexOf('.two{}') - code.indexOf('.one{}');
  assert.ok(gap > 0 && gap < two.length + 40, `the stylesheets are ${gap} characters apart`);
  assert.deepEqual([...context.one.styles], [one]);
  assert.deepEqual([...context.two.styles], [two]);
});

test('a bundle is ASCII, so a host page that declares no encoding reads its text correctly', async (t) => {
  const css = '.mark[_ngcontent-%COMP%]::after{content:"\u2022"}'.repeat(10);
  const { code, context } = await runBundle(t, {
    'main.js': `globalThis.label = "Mégse"; globalThis.view = { styles: [${JSON.stringify(css)}] };`,
  });
  // eslint-disable-next-line no-control-regex
  assert.match(code, /^[\x00-\x7f]*$/);
  assert.equal(context.label, 'Mégse');
  assert.deepEqual([...context.view.styles], [css]);
});

test('the packaged model exposes the same annotation policy to Node and the shared browser runtime', async () => {
  const require = createRequire(import.meta.url);
  const name = 'cedar-model-typescript-library';
  const browser = await import(`${name}/${require(`${name}/package.json`).module}`);
  for (const { IdentifierPolicy } of [require(name), browser]) {
    assert.equal(typeof IdentifierPolicy.isValidAnnotationKey, 'function');
    assert.equal(IdentifierPolicy.isValidAnnotationKey('https://example.org/note'), true);
    assert.equal(IdentifierPolicy.isValidAnnotationKey('urn:note'), true);
    assert.equal(IdentifierPolicy.isValidAnnotationKey('rdfs:comment'), false);
  }
});

test('a development snapshot goes to Nexus, under the CEDAR scope', () => {
  const metadata = packageMetadata({ version: '0.1.0-dev.20260829.abc1234', description: 'd' });

  assert.equal(metadata.name, '@org.metadatacenter/cedar-embeddable-designer');
  assert.equal(metadata.publishConfig.registry, 'https://nexus.bmir.stanford.edu/repository/npm-cedar/');
  assert.equal(metadata.publishConfig.tag, 'dev');
});

test('a release goes to the default registry, unscoped', () => {
  const metadata = packageMetadata({ version: '0.1.0', description: 'd' });

  assert.equal(metadata.name, 'cedar-embeddable-designer');
  assert.equal(metadata.publishConfig, undefined);
});

test('a release candidate that is not a dev snapshot is still a release', () => {
  assert.equal(packageMetadata({ version: '1.0.0-rc.1', description: 'd' }).name, 'cedar-embeddable-designer');
});

test('the package declares the licence the repository carries', () => {
  assert.equal(packageMetadata({ version: '0.1.0', description: 'd' }).license, 'BSD-2-Clause');
});

test('the declaration is what a host imports types from', () => {
  const metadata = packageMetadata({ version: '0.1.0', description: 'd' });

  assert.equal(metadata.types, 'cedar-embeddable-designer.d.ts');
  assert.deepEqual(metadata.sideEffects, [
    './cedar-embeddable-designer.js',
    './cedar-embeddable-designer.host-fonts.js',
  ]);
  assert.deepEqual(metadata.exports['.'], {
    types: './cedar-embeddable-designer.d.ts',
    default: './cedar-embeddable-designer.js',
  });
  assert.equal(metadata.exports['./cedar-embeddable-designer.js'], './cedar-embeddable-designer.js');
  assert.equal(metadata.exports['./host-fonts'], './cedar-embeddable-designer.host-fonts.js');
  assert.equal(
    metadata.exports['./cedar-embeddable-designer.host-fonts.js'],
    './cedar-embeddable-designer.host-fonts.js',
  );
  assert.equal(metadata.exports['./integration'], './integration.mjs');
  assert.equal(metadata.exports['./integration.mjs'], './integration.mjs');
  assert.equal(metadata.exports['./package.json'], './package.json');
  assert.ok(metadata.files.includes('cedar-embeddable-designer.d.ts'));
  assert.ok(metadata.files.includes('license.txt'));
});

test('both bundles ship, each beside the manifest that verifies it', () => {
  const { files, main } = packageMetadata({ version: '0.1.0', description: 'd' });

  assert.equal(main, 'cedar-embeddable-designer.js');
  for (const name of [
    'cedar-embeddable-designer.js',
    'bundle-manifest.json',
    'cedar-embeddable-designer.host-fonts.js',
    'bundle-manifest.host-fonts.json',
  ]) {
    assert.ok(files.includes(name), name);
  }
});

// A stand-in for the default bundle: the element, and one embedded face as the registrar writes it.
const FACE = '@font-face{font-family:"CEDAR Roboto";font-weight:400;src:url(data:font/woff2;base64,d09GMgAB)}';
const ELEMENT = 'customElements.define("cedar-embeddable-designer",class extends HTMLElement{});';
const standalone = Buffer.from(`${ELEMENT}var s=${JSON.stringify(FACE)};`);

test('a host-fonts bundle that embeds no font and is the smaller one is accepted', () => {
  assert.doesNotThrow(() => assertHostFontsBundle(standalone, Buffer.from(`${ELEMENT}var s="";`)));
});

test('a host-fonts bundle that declares a face or carries font data is refused', () => {
  assert.throws(() => assertHostFontsBundle(standalone, Buffer.from('@font-face{}')), /embeds a font \(@font-face\)/);
  assert.throws(
    () => assertHostFontsBundle(standalone, Buffer.from('url(data:font/woff2;base64,d09)')),
    /embeds a font \(font\/woff2\)/,
  );
});

test('a host-fonts bundle no smaller than the default one is refused', () => {
  const larger = Buffer.from(ELEMENT.repeat(4));
  assert.throws(() => assertHostFontsBundle(standalone, larger), /no smaller than the default one/);
});

test('a bundle that embeds only the version string is accepted', () => {
  const clean = Buffer.from('var v="1.0.4";customElements.define("cedar-embeddable-designer",class{});');
  assert.doesNotThrow(() => assertNoEmbeddedPackageMetadata(clean, 'standalone', '1.0.4'));
});

test('a bundle that embeds package.json metadata is refused', () => {
  const leaked = Buffer.from('var p={version:"1.0.4",devDependencies:{"esbuild":"0.28.2"}};');
  assert.throws(() => assertNoEmbeddedPackageMetadata(leaked, 'standalone', '1.0.4'), /embeds package\.json metadata/);
  const nexus = Buffer.from('var u="https://nexus.bmir.stanford.edu/repository/npm-cedar/";');
  assert.throws(() => assertNoEmbeddedPackageMetadata(nexus, 'standalone', '1.0.4'), /embeds package\.json metadata/);
});

test('a bundle that repeats the version string literal is refused', () => {
  const repeated = Buffer.from('var a="1.0.4",b="1.0.4";');
  assert.throws(
    () => assertNoEmbeddedPackageMetadata(repeated, 'standalone', '1.0.4'),
    /reports version 1\.0\.4 2 times/,
  );
});
