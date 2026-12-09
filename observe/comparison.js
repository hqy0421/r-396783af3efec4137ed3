import { columnMilestones, deliverySummary } from './analysis.js';

function difference(previous, current) {
  if (!Number.isFinite(previous) || !Number.isFinite(current)) {
    return null;
  }
  return current - previous;
}

function comparable(previous, current) {
  return previous.id !== current.id &&
    previous.edition === current.edition &&
    previous.outcome && current.outcome;
}

export class RunArchive {
  constructor(limit = 8) {
    this.limit = limit;
    this.entries = [];
  }

  retain(trace, edition) {
    const snapshot = trace.snapshot();
    if (!snapshot.outcome) {
      return;
    }
    const record = {
      snapshot,
      edition,
      summary: deliverySummary(snapshot),
      columns: columnMilestones(snapshot, edition),
    };
    const index = this.entries.findIndex(entry => entry.snapshot.id === snapshot.id);
    if (index >= 0) {
      this.entries[index] = record;
    } else {
      this.entries.push(record);
      if (this.entries.length > this.limit) {
        this.entries.shift();
      }
    }
  }

  candidates(current) {
    return this.entries.filter(entry => comparable(entry.snapshot, current));
  }

  compare(id, current, edition) {
    const previous = this.candidates(current).find(entry => entry.snapshot.id === id);
    if (!previous) {
      return null;
    }
    const summary = deliverySummary(current);
    const columns = columnMilestones(current, edition);
    const oldColumns = new Map(previous.columns.map(column => [column.id, column]));
    return {
      before: previous.snapshot.profile,
      after: current.profile,
      readDelta: summary.readCount - previous.summary.readCount,
      byteDelta: summary.byteCount - previous.summary.byteCount,
      firstByteDelta: difference(previous.summary.firstByte, summary.firstByte),
      firstSeenDelta: difference(previous.summary.firstSeen, summary.firstSeen),
      rows: columns.map(column => {
        const old = oldColumns.get(column.id);
        return {
          title: column.title,
          previousArrival: old?.arrived ?? null,
          currentArrival: column.arrived,
          arrivalDelta: difference(old?.arrived, column.arrived),
          seenDelta: difference(old?.seen, column.seen),
        };
      }),
    };
  }
}
