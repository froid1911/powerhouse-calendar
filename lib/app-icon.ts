/**
 * The calendar's drive icon. Connect draws a drive's tile from the drive's own
 * `icon` (an image URL), and an app can't declare one, so the app gives each
 * calendar drive this one. The SVG is `assets/brand/app-icon.svg`; a test
 * keeps the copy here identical.
 */
const APP_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" id="powerhouse-calendar-app-icon">\n  <title>Calendar</title>\n  <defs>\n    <linearGradient id="cal-tile" x1="0" y1="0" x2="1" y2="1">\n      <stop offset="0" stop-color="#f77a62"/>\n      <stop offset="1" stop-color="#b52f4a"/>\n    </linearGradient>\n  </defs>\n  <rect width="512" height="512" rx="68" fill="url(#cal-tile)"/>\n  <path fill="none" stroke="#ffffff" stroke-linecap="round" stroke-linejoin="round" stroke-width="22" d="M156 136H356a40 40 0 0 1 40 40V360a40 40 0 0 1-40 40H156a40 40 0 0 1-40-40V176a40 40 0 0 1 40-40ZM116 214H396M192 104V160M320 104V160"/>\n  <g fill="#ffffff">\n    <circle cx="184" cy="272" r="15"/>\n    <circle cx="250" cy="272" r="15"/>\n    <circle cx="324" cy="272" r="15"/>\n    <circle cx="184" cy="340" r="15"/>\n    <circle cx="250" cy="340" r="15"/>\n  </g>\n  <rect x="290" y="306" width="68" height="68" rx="18" fill="#ffd25c"/>\n</svg>';

/** The app icon as a self-contained image URL, so it works on any host. */
export const APP_ICON_URL = `data:image/svg+xml,${encodeURIComponent(APP_ICON_SVG)}`;

// Every version of the icon carries this id, so a later one can replace it.
const MARK = encodeURIComponent('id="powerhouse-calendar-app-icon"');

/**
 * The icon to give a drive: ours when it has none, or has an earlier version
 * of ours; null when it has the current one, or one that someone chose.
 */
export function driveIconToSet(
  current: string | null | undefined,
): string | null {
  if (!current?.trim()) return APP_ICON_URL;
  const ours =
    current.startsWith("data:image/svg+xml,") && current.includes(MARK);
  return ours && current !== APP_ICON_URL ? APP_ICON_URL : null;
}
