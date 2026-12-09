import { columnMilestones, deliverySummary, matchWrites } from './analysis.js';
import { auditIntervals } from './waterfall.js';

function roundedTrace(records, fields) {
  return records.map(record => {
    const saved = { ...record };
    for (const field of fields) {
      if (Number.isFinite(saved[field])) {
        saved[field] = Math.round(saved[field] * 1000) / 1000;
      }
    }
    return saved;
  });
}

function browserRecord(snapshot, edition) {
  const { resource, elapsed, outcome, bytes, header } = snapshot;
  return {
    elapsed,
    outcome,
    bytes,
    header,
    resource,
    reads: roundedTrace(snapshot.reads, ['at']),
    frames: roundedTrace(snapshot.frames, ['at']),
    exposures: roundedTrace(snapshot.exposures, ['at']),
    visits: roundedTrace(snapshot.actions, ['at']),
    milestones: columnMilestones(snapshot, edition),
    timing: deliverySummary(snapshot),
  };
}

function senderRecord(journal) {
  if (!journal) {
    return null;
  }
  const { id, state, writtenBytes, expectedBytes, elapsed, reason, blockedWrites } = journal;
  return {
    id,
    state,
    reason,
    writtenBytes,
    expectedBytes,
    elapsed,
    blockedWrites,
    writes: roundedTrace(journal.writes, ['at']),
  };
}

export function composeReceipt(snapshot, edition) {
  if (edition.id !== snapshot.edition) {
    throw new Error('Receipt catalogue belongs to another edition');
  }
  if (!snapshot.outcome) {
    throw new Error('Wait for the dispatch to end before saving its measurements');
  }
  if (snapshot.server && snapshot.server.id !== snapshot.id) {
    throw new Error('Receipt sender journal belongs to another dispatch');
  }
  const coverage = matchWrites(snapshot);
  return {
    version: 1,
    run: snapshot.id,
    edition: { id: edition.id, title: edition.title, date: edition.date },
    profile: snapshot.profile,
    clocks: {
      browser: 'Milliseconds from browser dispatch setup',
      intersectionOrigin: snapshot.origin,
      sender: 'Milliseconds from server beginning its write loop',
    },
    browser: browserRecord(snapshot, edition),
    sender: senderRecord(snapshot.server),
    coverage,
    accounting: auditIntervals(snapshot, coverage),
    notes: [...snapshot.notes],
  };
}

export function receiptFilename(receipt) {
  const prefix = [receipt.edition.id, receipt.profile, receipt.run.slice(0, 8)];
  return prefix.join('-') + '-dispatch.json';
}
