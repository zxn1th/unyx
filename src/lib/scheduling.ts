export interface TimeSlot { start: number; end: number }
/** Fits whole tasks into the available window without overlapping existing commitments. */
export function allocateBlocks(durations: number[], occupied: TimeSlot[], start: number, end: number): (TimeSlot | null)[] {
  const busy = occupied.filter(s => Number.isFinite(s.start) && s.end > s.start).sort((a, b) => a.start - b.start);
  let cursor = start;
  return durations.map(minutes => {
    const duration = Math.max(5, Math.min(240, Number.isFinite(minutes) ? minutes : 30)) * 60000;
    let candidate = cursor;
    for (const slot of busy) {
      if (slot.end <= candidate) continue;
      if (candidate + duration <= slot.start) break;
      candidate = slot.end;
    }
    if (candidate + duration > end) return null;
    cursor = candidate + duration;
    return { start: candidate, end: cursor };
  });
}
