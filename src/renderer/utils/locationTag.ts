/**
 * Location notes on visits ("Tigard", "97223") — shown on the calendar so visits in the
 * same area are easy to spot and group. Each place keeps one steady colour, so "Tigard"
 * looks the same on every day and every view.
 */
import { LOCATION_TAG_COLOR_COUNT } from '../../shared/types';

// Strong, well-separated colours: they have to stand out against the pale visit blocks,
// and no two should be easy to confuse at a glance. Two are light with dark text so the
// set differs in brightness as well as hue.
const TAG_COLORS: Array<{ bg: string; fg: string }> = [
  { bg: '#1d4ed8', fg: '#ffffff' }, // blue
  { bg: '#f59e0b', fg: '#3b2300' }, // amber (light)
  { bg: '#15803d', fg: '#ffffff' }, // green
  { bg: '#b91c1c', fg: '#ffffff' }, // red
  { bg: '#7e22ce', fg: '#ffffff' }, // purple
  { bg: '#0e7490', fg: '#ffffff' }, // cyan
  { bg: '#db2777', fg: '#ffffff' }, // pink
  { bg: '#475569', fg: '#ffffff' }, // slate
  { bg: '#84cc16', fg: '#1a2e05' }, // lime (light)
];

if (TAG_COLORS.length !== LOCATION_TAG_COLOR_COUNT) {
  console.warn('locationTag: palette size and LOCATION_TAG_COLOR_COUNT have drifted apart');
}

/** "  tigard " and "Tigard" are the same place. */
export function locationKey(text: string | null | undefined): string {
  return (text || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Background + text colour for a location tag. `slot` is the colour the place was given
 * when it was first typed (appointment.location_color); without one, the colour is picked
 * from the text so the same place still always looks the same.
 */
export function locationTagStyle(text: string | null | undefined, slot?: number | null): { backgroundColor: string; color: string } {
  let index: number;
  if (typeof slot === 'number' && slot >= 0) {
    index = slot;
  } else {
    const key = locationKey(text);
    let hash = 5381;
    for (let i = 0; i < key.length; i++) hash = ((hash * 33) ^ key.charCodeAt(i)) >>> 0;
    index = hash;
  }
  const c = TAG_COLORS[index % TAG_COLORS.length];
  return { backgroundColor: c.bg, color: c.fg };
}
