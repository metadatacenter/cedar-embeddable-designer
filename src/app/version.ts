import { version } from '../../package.json';

/**
 * The designer's version, read directly from `package.json` so the header
 * identity stays in sync with the shipped package.
 *
 * Because this changes on every build, `visual.spec.ts` masks the header
 * version stamp in screenshots.
 */
export const CED_VERSION: string = versionLabel(version, typeof CEDAR_LOCAL_BUILD !== 'undefined' && CEDAR_LOCAL_BUILD);

/** Set by `scripts/build.mjs` when the local reactor builds the working tree. */
declare const CEDAR_LOCAL_BUILD: boolean | undefined;

/**
 * The version as the header shows it. `package.json` carries the version last published, whose date
 * and commit are not those of the working tree a local build ships, so a local build says it is one.
 */
export function versionLabel(published: string, local: boolean): string {
  return local ? `${published.split('-')[0]}-local` : published;
}
