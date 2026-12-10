/** Reject bundles whose source, installed CEDAR libraries, build output or bytes changed. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { VARIANTS } from './make-bundle.mjs';
import { ROOT, resolveBuildOutput } from './build-output.mjs';

import { verifyProvenance } from './build-provenance.mjs';

const die = (message) => {
  console.error(`\n  bundle-fresh: ${message}\n`);
  process.exit(1);
};

for (const { label, dist, out, manifest: manifestFile } of VARIANTS) {
  const name = relative(ROOT, out);
  if (!existsSync(out)) {
    die(`${name} is missing. Run: npm run dist`);
  }

  if (!existsSync(manifestFile)) die(`Provenance of the ${label} bundle is missing. Run: npm run dist`);
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  try {
    verifyProvenance(manifest.provenance, ROOT, dist);
  } catch (error) {
    die(error.message);
  }
  const output = resolveBuildOutput(dist);

  /*
   * Verify the exact input chunk list as well as provenance, so a renamed or
   * newly split chunk in the build output cannot leave a stale bundle undetected.
   */
  const current = output.inputs.map((input) => relative(ROOT, input.path));
  if (JSON.stringify(manifest.inputs) !== JSON.stringify(current)) {
    die(
      `the build output no longer matches the files the ${label} bundle was made from.\n` +
        `  bundle: ${manifest.inputs.join(', ')}\n` +
        `  build:  ${current.join(', ')}\n` +
        '  Run: npm run dist',
    );
  }

  const digest = createHash('sha256').update(readFileSync(out)).digest('hex');
  if (manifest.sha256 !== digest) {
    die(`${name} has changed since it was built. Run: npm run dist`);
  }

  console.log(`  bundle-fresh: ${label} ${manifest.sha256.slice(0, 12)}… matches the build.`);
}
