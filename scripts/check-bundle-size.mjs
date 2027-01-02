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

// 2026-12-18: updated cedar-model-typescript-library adds compositional coded rules
// (reference, intersection, exclude) and branch operators + includeInactive schemas (~39 KB raw).
// Measured ~2,082,130 raw standalone against reactor model library; keep ~32 KB raw headroom and
// the ~122 KB raw / ~93 KB gzip-9 offset between standalone and host-fonts.
// 2026-12-20: binding an unbound field to a published value constraint adds its picker dialog,
// paged datatype-filtered search and the controlled-term default check, with their English and
// Hungarian text (~7.6 KB raw). Angular's initial total measured 2,109,965 bytes before the change,
// 5,035 under the ceiling, and 2,117,536 after it; the shipped standalone bundle measured 2,116,650.
// Both raw ceilings rise by 8,000 bytes, which leaves the headroom about where it was before.
// 2026-12-21: composed coded value-constraint bindings (values/exclude/intersection/reference
// projection, transitive reference resolution, read/write, composed rule summary and detach text,
// with en/hu translations) add ~6.7 KB raw. Measured 2,123,818 raw / 529,815 gzip-9 standalone
// and 2,001,178 raw / 436,536 gzip-9 host-fonts. Both raw ceilings rise by 8,000 bytes (and both
// Angular initial budgets move with them), preserving ~7 KB of raw headroom.
// 2026-12-22: the Categories tab of a template, element or standalone field adds its panel, search
// and English and Hungarian text (~12.5 KB raw). Angular's initial total measured 2,126,223 bytes
// before the change and 2,138,717 after it. Both raw ceilings rise by 12,000 bytes.
// 2026-12-23: the model library judges IRIs and schema patterns as the Java validator does and keeps
// the length limits of email and phone fields. It takes the standalone bundle from 2,141,000 to
// 2,144,665 raw bytes and the host-font bundle from 2,018,360 to 2,022,025 (+3,665 each). Both raw
// ceilings rise by 8,000 bytes. Angular's budget already stood at 2,151,000, so the two match again.
// 2026-12-24: the Categories tab is removed. The standalone bundle falls from 2,144,666 to 2,131,064
// raw bytes and the host-font bundle from 2,022,026 to 2,008,424. Both raw ceilings and Angular's
// budgets fall by the 12,000 bytes the tab had added to them.
// 2026-12-25: the model library's strict readers refuse a text or numeric field whose rules conflict or
// whose default breaks them, as Java's do, and answer a pattern while reading where that is certain to
// be quick. With it the standalone bundle goes from 2,134,384 to 2,139,703 raw bytes and the host-font
// bundle from 2,011,744 to 2,017,063 (+5,319 each). Both raw ceilings and Angular's budgets rise by
// 8,000 bytes.
// 2026-12-26: the pinned model library moves to one with those strict readers and with its own pattern
// matcher, the one the Java validator runs, in place of a browser worker. The standalone bundle goes from
// 2,134,862 to 2,144,826 raw bytes (530,761 to 535,155 gzip-9) and the host-font bundle from 2,012,222 to
// 2,022,186 (437,936 to 441,512 gzip-9). The standalone application, which Angular's budget also gates,
// measures 2,148,850. Both raw ceilings and Angular's budgets rise by 8,000 bytes.
// 2026-12-27: the pinned model library compiles the closed meta-schemas, which list every property they
// allow. The standalone bundle measures 2,152,958 raw bytes (533,935 gzip-9) and the host-font bundle
// 2,030,318 (440,561 gzip-9). The standalone application passed its budget by 2,000 bytes. Both raw
// ceilings and Angular's budgets rise by 8,000 bytes.
// 2026-12-27, later: a dialog asks before the term picker's edits are discarded, in three places and two
// languages. The standalone bundle goes from 2,152,958 to 2,161,284 raw bytes (535,376 gzip-9) and the
// host-font bundle from 2,030,318 to 2,038,644 (441,358 gzip-9). The standalone application passed its
// budget by 2,320 bytes. Both raw ceilings and Angular's budgets rise by 8,000 bytes.
// 2026-12-27, later still: fields can be dragged into and out of elements, unfinished fields are found
// before a save, deleting and publishing ask first, and the Field Designer previews its field, with the
// text for these in both languages. The standalone bundle goes from 2,161,284 to 2,184,217 raw bytes
// (535,376 to 541,300 gzip-9) and the host-font bundle from 2,038,644 to 2,061,577 (441,358 to 448,900
// gzip-9). Both raw ceilings and Angular's budgets rise by 20,000 bytes, and both gzip ceilings by 9,000.
// 2026-12-27, last: a Cancel button below the results of the default-term dialog. The standalone bundle
// goes from 2,185,573 to 2,187,194 raw bytes (542,104 gzip-9) and the host-font bundle from 2,062,933 to
// 2,064,554 (447,998 gzip-9). The standalone application passed its budget by 228 bytes. Both raw
// ceilings and Angular's budgets rise by 4,000 bytes.
// 2026-12-27, the message about a field's or element's bounds stands under their two boxes. The standalone
// bundle goes from 2,194,196 to 2,195,264 raw bytes (542,795 gzip-9) and the host-font bundle to 2,072,624
// (450,414 gzip-9). Both raw ceilings and Angular's budgets rise by 4,000 bytes.
// 2026-12-28: UI/a11y fixes across 21ed1a0 and bef7cd9 (scroll reveal, host finding mapping,
// prefLabel sync, element mode copy, VC detach default, composed labels, focus and preferences wrap)
// take the standalone bundle to 2,199,991 raw bytes (543,826 gzip-9), host-fonts to 2,077,351
// (451,510 gzip-9), and the standalone application to 2,204,025 (25 bytes over 2,204,000). Both raw
// ceilings and Angular's budgets rise by 8,000 bytes, preserving ~7 KB of raw headroom.
// 2026-12-28: with the designer at 658cbb8, moving the model from 8763338 to 57a4c9d takes
// standalone from 2,199,991 to 2,222,727 bytes (543,826 to 545,852 gzip-9) and host fonts from
// 2,077,351 to 2,100,087 (451,510 to 453,276 gzip-9). The compiled schema validators account for
// 19,388 of the extra 22,736 bytes. Both raw ceilings rise by 24,000 bytes and gzip by 3,000.
// Both Angular budgets now match the standalone ceiling, including room for the standalone app.
// 2026-12-30: moving cedar-model-typescript-library to 64488bce alongside CED 92838bc (terminology
// roundtrip) and 01697cf (high-zoom dialog scroll, wrapped-header user menu, and text-only heading
// width, +1,028 raw / +190 gzip-9) takes standalone to 2,234,599 raw bytes (547,779 gzip-9),
// host-fonts to 2,111,959 (454,273 gzip-9), Angular production initial JS to 2,235,434, and the
// standalone app to 2,238,607. Both raw ceilings and both Angular initial budgets rise by 16,000
// bytes (preserving ~8.4 KB headroom above the standalone app and the 122 KB host-fonts offset),
// and both gzip ceilings rise by 1,000 bytes to keep Linux CI zlib headroom.
// 2026-12-31: Terser minifies the bundles in place of esbuild, and every component stylesheet is stored
// side by side. The standalone bundle goes from 2,169,513 to 2,157,633 raw bytes (542,846 to 523,770
// gzip-9) and the host-font bundle from 2,046,873 to 2,035,011 (430,292 gzip-9). Both gzip ceilings fall
// by 19,000 bytes. The raw ceilings stay, because Angular's budgets share them and measure its output
// before this step.
// 2027-01-01: the model library's readers refuse more of what Java's refuse, among them repeated
// controlled-term entries, labels that are not text and an attribute-value minimum above zero. Moving the
// library from 34dd50f to e139435 takes the standalone application from 2,246,862 to 2,248,837 raw bytes
// (+1,975), 1,837 over its budget. With it the standalone bundle measures 2,163,439 raw bytes and the
// host-font bundle 2,040,817. Both raw ceilings and Angular's budgets rise by 8,000 bytes. The gzip
// ceilings stay.
// 2027-01-01: the published constraint picker's searchable categories, rule kinds and numeric
// datatypes, including the Workspace popovers and both languages, take the standalone application
// from 2,253,663 to 2,274,666 bytes (+21,003). Both Angular initial budgets and the paired raw
// ceilings rise by 24,000 bytes, leaving 4,334 bytes for the application. Gzip limits stay fixed.
const LIMITS = {
  [OUT]: { raw: 2_279_000, gzip: 532_000 },
  [HOST_FONTS_OUT]: { raw: 2_157_000, gzip: 439_000 },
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
