/**
 * A ceiling on what an embedder downloads.
 *
 * The gate is on the shipped file rather than on Angular's intermediate output,
 * because the shipped file is what the limit is actually about. Both a raw and a
 * gzip figure, because a CDN serves the compressed one and a file: URL serves the
 * raw one, and the two do not move together.
 *
 * The standalone bundle embeds Roboto so a host page is not obliged to load a
 * typeface for the designer. `cedar-embeddable-designer.host-fonts.js` omits the
 * embedded faces for hosts that register CEDAR fonts page-wide (~122 KB raw /
 * ~93.6 KB gzip-9 smaller); its ceilings stay offset by that difference so both
 * bundles keep the same headroom and move together.
 *
 * The limits leave headroom deliberately. Raising one is a decision to be taken
 * on evidence and recorded here, not a step in making a build pass. Measure
 * compressed headroom from CI: macOS system zlib compresses these bundles about
 * 1.3 KB smaller than CI's Node zlib.
 *
 * `angular.json`'s `initial` budget gates the same bytes: Angular sums main.js and
 * polyfills.js, which is exactly what make-bundle.mjs concatenates. It therefore carries
 * `LIMITS[OUT].raw` below as its `maximumError` and no warning band, so the two cannot
 * disagree about the same artifact. Move both together, or neither. Angular cannot gate
 * the gzip figure, which stays this script's alone.
 */
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { HOST_FONTS_OUT, OUT, VARIANTS, readManifest } from './make-bundle.mjs';

// 2026-12-13, controlled-term previews and the value set workbench. The two
// authoring tools ship in each single-file embed, including both languages.
// Measured standalone 2,199,314 raw / 527,828 gzip-9 bytes and host fonts
// 2,076,662 raw / 435,106 gzip-9 bytes. Allow for CI zlib variation above.
// Keep both variants within about 2 KB raw and 3.5 KB gzip of those totals.
const LIMITS = {
  [OUT]: { raw: 2_201_000, gzip: 531_000 },
  [HOST_FONTS_OUT]: { raw: 2_078_700, gzip: 438_000 },
};

const format = (bytes) => `${bytes.toLocaleString('en-US')} bytes`;

let failed = false;
for (const { label, out, manifest: manifestFile } of VARIANTS) {
  const bundle = readFileSync(out);
  const manifest = readManifest(manifestFile);

  if (bundle.length !== manifest.bytes) {
    console.error(`  ${label}: bundle is ${format(bundle.length)} but its manifest says ${format(manifest.bytes)}.`);
    console.error('  Run: npm run bundle');
    process.exit(1);
  }

  const gzip = gzipSync(bundle, { level: 9 }).length;
  for (const [measure, actual, limit] of [
    ['raw', bundle.length, LIMITS[out].raw],
    ['gzip-9', gzip, LIMITS[out].gzip],
  ]) {
    const headroom = limit - actual;
    if (headroom < 0) {
      console.error(
        `  ${label} ${measure}: ${format(actual)} exceeds its ${format(limit)} ceiling by ${format(-headroom)}.`,
      );
      failed = true;
    } else {
      console.log(`  ${label} ${measure}: ${format(actual)}, ${format(headroom)} under the ceiling.`);
    }
  }
}

process.exit(failed ? 1 : 0);
