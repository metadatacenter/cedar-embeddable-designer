import { integrationFiles } from './build-integration.mjs';
/**
 * What the published package contains, and which registry it belongs to.
 *
 * Shared by the staging step and the verification step so the two cannot
 * disagree about either question.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './build-output.mjs';
import { VARIANTS, sha256 } from './make-bundle.mjs';

import { verifyProvenance } from './build-provenance.mjs';

export const TYPES = join(ROOT, 'dist-types/ced-public-api.d.ts');
export const TARGET = join(ROOT, 'dist-npm/cedar-embeddable-designer');

export const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/**
 * The two channels the designer publishes on, and which one a version selects.
 *
 * A development snapshot goes to the CEDAR Nexus under the `@org.metadatacenter`
 * scope; a release goes to public npmjs unscoped. The channel is derived from the
 * version rather than passed at publish time, so a snapshot cannot be published
 * as a release by forgetting a flag. The scope is what makes selective resolution
 * possible: npm routes by scope, so an embedding application can take this one
 * package from Nexus while everything else comes from npmjs.
 */
const NEXUS_REGISTRY = 'https://nexus.bmir.stanford.edu/repository/npm-cedar/';
const DEV_VERSION = /-dev\./;

export function packageMetadata(rootPackage = readJson(join(ROOT, 'package.json'))) {
  const isDev = DEV_VERSION.test(rootPackage.version);
  return {
    name: isDev ? '@org.metadatacenter/cedar-embeddable-designer' : 'cedar-embeddable-designer',
    version: rootPackage.version,
    description: rootPackage.description,
    // The bundle is a side-effecting script that registers a custom element and
    // exports nothing, so `main` is a courtesy and `types` is what a host imports
    // `CedConfig` from. The declaration also carries the `HTMLElementTagNameMap`
    // entry that makes `document.querySelector('cedar-embeddable-designer')` typed.
    main: 'cedar-embeddable-designer.js',
    types: 'cedar-embeddable-designer.d.ts',
    sideEffects: ['./cedar-embeddable-designer.js', './cedar-embeddable-designer.host-fonts.js'],
    exports: {
      '.': {
        types: './cedar-embeddable-designer.d.ts',
        default: './cedar-embeddable-designer.js',
      },
      './cedar-embeddable-designer.js': './cedar-embeddable-designer.js',
      './host-fonts': './cedar-embeddable-designer.host-fonts.js',
      './cedar-embeddable-designer.host-fonts.js': './cedar-embeddable-designer.host-fonts.js',
      './integration': './integration.mjs',
      './integration.mjs': './integration.mjs',
      './package.json': './package.json',
    },
    files: [
      'integration.mjs',
      'integration-manifest.json',
      'integration-licenses.txt',
      'cedar-embeddable-designer.js',
      'cedar-embeddable-designer.host-fonts.js',
      'cedar-embeddable-designer.d.ts',
      'bundle-manifest.json',
      'bundle-manifest.host-fonts.json',
      'README.md',
      'CHANGELOG.md',
      'license.txt',
    ],
    // A release carries no publishConfig, so it goes to registry.npmjs.org under
    // `latest`. A snapshot names Nexus here, so the destination cannot be lost by
    // forgetting a flag. The tag still has to be passed on the command line.
    ...(isDev ? { publishConfig: { registry: NEXUS_REGISTRY, tag: 'dev' } } : {}),
    repository: { type: 'git', url: 'git+https://github.com/metadatacenter/cedar-embeddable-designer.git' },
    keywords: ['metadata', 'CEDAR', 'template', 'designer', 'Web Component'],
    author: 'Metadata Center',
    license: 'BSD-2-Clause',
    bugs: { url: 'https://github.com/metadatacenter/cedar-embeddable-designer/issues' },
    homepage: 'https://github.com/metadatacenter/cedar-embeddable-designer#readme',
  };
}

/**
 * Refuse a host-fonts bundle that is not one.
 *
 * Both bundles are built from the same sources and differ only in the font registrar, so the
 * host-fonts bundle must declare no face, embed no font data and be the smaller of the two. The
 * designer draws its icons as inline SVG, so that bundle has no face of any kind to keep.
 */
export function assertHostFontsBundle(bundle, hostFontsBundle) {
  for (const marker of ['@font-face', 'font/woff2']) {
    if (hostFontsBundle.includes(Buffer.from(marker))) {
      throw new Error(`the host-fonts bundle embeds a font (${marker}).\n  Run: npm run build && npm run bundle`);
    }
  }
  if (hostFontsBundle.length >= bundle.length) {
    throw new Error(
      'the host-fonts bundle is no smaller than the default one.\n  Run: npm run build && npm run bundle',
    );
  }
}

const FORBIDDEN_PACKAGE_METADATA_MARKERS = [
  '"devDependencies"',
  'devDependencies:',
  '"publishConfig"',
  'publishConfig:',
  '"allowScripts"',
  'allowScripts:',
  '"cedarJavaConformance"',
  'cedarJavaConformance:',
  '"test:ci"',
  'nexus.bmir.stanford.edu',
  '@org.metadatacenter/cedar-design-tokens',
];

/**
 * Refuse a compiled bundle that embeds `package.json` metadata or repeats the package version
 * literal, which breaks platform-release byte-equivalence verification.
 */
export function assertNoEmbeddedPackageMetadata(bundle, label, version) {
  for (const marker of FORBIDDEN_PACKAGE_METADATA_MARKERS) {
    if (bundle.includes(Buffer.from(marker))) {
      throw new Error(
        `the ${label} bundle embeds package.json metadata (${marker}). Import only \`{ version }\` from package.json.`,
      );
    }
  }
  if (version) {
    const literal = Buffer.from(JSON.stringify(version));
    let count = 0;
    let offset = 0;
    while ((offset = bundle.indexOf(literal, offset)) !== -1) {
      count++;
      offset += literal.length;
    }
    if (count > 1) {
      throw new Error(
        `the ${label} bundle reports version ${version} ${count} times (maximum 1). Import only \`{ version }\` from package.json.`,
      );
    }
  }
}

/** Both bundles and their manifests, each refused if the two do not agree. */
export function assertSourceBundle() {
  const { version } = readJson(join(ROOT, 'package.json'));
  const bundles = VARIANTS.map(({ label, dist, out, manifest: manifestFile }) => {
    if (!existsSync(out) || !existsSync(manifestFile)) {
      throw new Error(`the ${label} bundle is missing.\n  Run: npm run bundle`);
    }
    const bundle = readFileSync(out);
    const manifest = readJson(manifestFile);
    verifyProvenance(manifest.provenance, ROOT, dist);
    if (sha256(bundle) !== manifest.sha256) {
      throw new Error(`the ${label} bundle does not match its manifest digest.\n  Run: npm run bundle`);
    }
    assertNoEmbeddedPackageMetadata(bundle, label, version);
    return { bundle, manifest };
  });
  if (!existsSync(TYPES)) {
    throw new Error('the published declaration is missing.\n  Run: npm run types:public');
  }
  const [standalone, hosted] = bundles;
  assertHostFontsBundle(standalone.bundle, hosted.bundle);
  return { ...standalone, hosted };
}

/** Every file the staged package should contain, by name. */
export function expectedFiles() {
  const { version } = readJson(join(ROOT, 'package.json'));
  const { bundle, manifest, hosted } = assertSourceBundle();
  const integration = integrationFiles();
  if (integration['integration.mjs']) {
    assertNoEmbeddedPackageMetadata(integration['integration.mjs'], 'integration', version);
  }
  return {
    ...integration,
    'cedar-embeddable-designer.js': bundle,
    'cedar-embeddable-designer.host-fonts.js': hosted.bundle,
    'cedar-embeddable-designer.d.ts': readFileSync(TYPES),
    'bundle-manifest.json': Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`),
    'bundle-manifest.host-fonts.json': Buffer.from(`${JSON.stringify(hosted.manifest, null, 2)}\n`),
    'README.md': readFileSync(join(ROOT, 'README.md')),
    'CHANGELOG.md': readFileSync(join(ROOT, 'CHANGELOG.md')),
    'license.txt': readFileSync(join(ROOT, 'license.txt')),
    'package.json': Buffer.from(`${JSON.stringify(packageMetadata(), null, 2)}\n`),
  };
}
