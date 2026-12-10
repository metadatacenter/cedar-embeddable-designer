import { version } from '../../package.json';

/**
 * The designer's version, read directly from `package.json` so the header
 * identity stays in sync with the shipped package.
 *
 * Because this changes on every build, `visual.spec.ts` masks the header
 * version stamp in screenshots.
 */
export const CED_VERSION: string = version;
