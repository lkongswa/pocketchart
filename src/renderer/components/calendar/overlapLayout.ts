/**
 * Side-by-side layout for everything drawn in one day column of the time grid:
 * visits, admin blocks and waiting calendar events. They all go through the
 * same layout so that two things sharing time never sit on top of each other.
 */

export interface LayoutItem {
  /** Unique within the column, e.g. "appt-12", "block-3", "cal-7". */
  key: string;
  /** Minutes from midnight. */
  start: number;
  durationMinutes: number;
}

export interface LayoutSlot {
  /** Which side-by-side lane the item sits in, from the left (0-based). */
  index: number;
  /** How many lanes its group of overlapping items uses. */
  total: number;
}

/**
 * Items that touch in time, directly or through a chain of others, form one
 * group. Each group is split into the fewest lanes where no two items in a
 * lane share time, and every item in the group gets the same lane width, so
 * nothing can cover anything else.
 *
 * `minVisualMinutes` is the shortest an item is ever drawn (short items get a
 * minimum height), so a 5-minute item still counts as taking that much room.
 */
export function computeOverlapLayout(
  items: LayoutItem[],
  minVisualMinutes = 0
): Map<string, LayoutSlot> {
  const result = new Map<string, LayoutSlot>();
  if (items.length === 0) return result;

  const ranges = items
    .map((item, order) => ({
      key: item.key,
      order,
      start: item.start,
      end: item.start + Math.max(item.durationMinutes, minVisualMinutes, 1),
    }))
    // Earliest first; for the same start the longer one goes left; then input order.
    .sort((a, b) => a.start - b.start || b.end - a.end || a.order - b.order);

  let group: typeof ranges = [];
  let laneEnds: number[] = [];
  let groupEnd = -Infinity;
  const lanes = new Map<string, number>();

  const closeGroup = () => {
    for (const r of group) {
      result.set(r.key, { index: lanes.get(r.key) || 0, total: Math.max(laneEnds.length, 1) });
    }
    group = [];
    laneEnds = [];
  };

  for (const r of ranges) {
    if (r.start >= groupEnd) closeGroup();
    let lane = laneEnds.findIndex((end) => end <= r.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(r.end);
    } else {
      laneEnds[lane] = r.end;
    }
    lanes.set(r.key, lane);
    group.push(r);
    groupEnd = Math.max(groupEnd, r.end);
  }
  closeGroup();

  return result;
}

/** "HH:MM" to minutes from midnight. */
export function timeToMinutes(time: string): number {
  const [h, m] = time.split(':');
  return (parseInt(h, 10) || 0) * 60 + (parseInt(m, 10) || 0);
}
