/** Placement rules for the time grid. */

export type Slot = { column: number; columns: number };

/** Puts events that overlap next to each other, each cluster in equal columns. */
export function overlapColumns(
  items: readonly { start: number; end: number }[],
): Slot[] {
  const order = items
    .map((item, index) => ({ ...item, index }))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const slots: Slot[] = items.map(() => ({ column: 0, columns: 1 }));
  let cluster: number[] = [];
  let ends: number[] = [];
  let clusterEnd = -Infinity;
  const close = () => {
    for (const index of cluster) slots[index].columns = ends.length;
    cluster = [];
    ends = [];
  };
  for (const item of order) {
    if (item.start >= clusterEnd) {
      close();
      clusterEnd = -Infinity;
    }
    let column = ends.findIndex((end) => end <= item.start);
    if (column === -1) column = ends.length;
    ends[column] = item.end;
    slots[item.index].column = column;
    cluster.push(item.index);
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  close();
  return slots;
}
