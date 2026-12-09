function afterOrigin(value, origin) {
  return Number.isFinite(value) ? Math.max(0, value - origin) : null;
}

function addPoint(row, track, time, label, detail = '') {
  if (!Number.isFinite(time)) {
    return;
  }
  row.events.push({
    track,
    from: time,
    to: time,
    label,
    detail,
  });
}

function addInterval(row, track, from, to, label, detail = '') {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) {
    return;
  }
  row.events.push({ track, from, to, label, detail });
}

function lane(id, label) {
  return { id, label, events: [] };
}

function requestLane(snapshot) {
  const row = lane('resource', 'Fetch resource');
  const entry = snapshot.resource;
  if (entry) {
    addInterval(row, 'waiting', entry.request, entry.responseStart, 'Wait for response');
    addInterval(row, 'receiving', entry.responseStart, entry.responseEnd, 'Resource transfer');
  }
  addPoint(row, 'headers', snapshot.header?.at, 'Headers exposed to script');
  if (snapshot.outcome) {
    addPoint(row, 'terminal', snapshot.elapsed, 'Body ' + snapshot.outcome.state);
  }
  return row;
}

function consumptionLane(snapshot) {
  const row = lane('reads', 'Browser reads');
  for (const read of snapshot.reads) {
    const detail = '[' + read.start + ', ' + read.end + ')';
    addPoint(row, 'receiving', read.at, 'Read ' + (read.index + 1), detail);
  }
  return row;
}

function columnLanes(snapshot, edition, horizon) {
  const lanes = new Map(edition.cards.map(card => {
    return [card.id, lane(card.id, card.title)];
  }));
  const openings = new Map();
  for (const frame of snapshot.frames) {
    const row = lanes.get(frame.column);
    if (row) {
      addPoint(row, 'arrival', frame.at, 'Complete HTML', '[' + frame.start + ', ' + frame.end + ')');
    }
  }
  for (const sample of snapshot.exposures) {
    if (!lanes.has(sample.column)) {
      continue;
    }
    const time = afterOrigin(sample.sampledAt, snapshot.origin) ?? sample.at;
    const from = openings.get(sample.column);
    if (sample.visible && from === undefined) {
      openings.set(sample.column, time);
    } else if (!sample.visible && from !== undefined) {
      addInterval(lanes.get(sample.column), 'exposure', from, time, 'In reading window');
      openings.delete(sample.column);
    }
  }
  for (const [id, from] of openings) {
    addInterval(lanes.get(id), 'exposure', from, horizon, 'Still in reading window');
  }
  const collected = lane('volume', 'Collected edition');
  for (const action of snapshot.actions) {
    const row = action.tier === 'volume' ? collected : lanes.get(action.column);
    if (row) {
      addPoint(row, 'visit', action.at, action.tier + ' reading opened');
    }
  }
  return collected.events.length ? [...lanes.values(), collected] : [...lanes.values()];
}

function scaleFor(horizon) {
  const ideal = Math.max(20, horizon) / 5;
  const power = 10 ** Math.floor(Math.log10(ideal));
  const size = [1, 2, 5, 10].map(n => n * power).find(n => n >= ideal);
  const max = Math.max(size, Math.ceil(horizon / size) * size);
  const ticks = [];
  for (let at = 0; at <= max; at += size) {
    ticks.push(at);
  }
  return { max, ticks };
}

export function browserWaterfall(snapshot, edition, horizon = snapshot.elapsed) {
  const end = Math.max(
    horizon,
    snapshot.resource?.responseEnd ?? 0,
    snapshot.exposures.at(-1)?.at ?? 0,
    snapshot.actions.at(-1)?.at ?? 0,
  );
  const rows = [
    requestLane(snapshot),
    consumptionLane(snapshot),
    ...columnLanes(snapshot, edition, end),
  ];
  for (const row of rows) {
    row.events.sort((a, b) => a.from - b.from || a.to - b.to);
  }
  return {
    rows,
    ...scaleFor(end),
  };
}

function contiguous(ranges, expected) {
  let offset = 0;
  for (const range of ranges) {
    if (range.start !== offset || range.end <= offset) {
      return false;
    }
    offset = range.end;
  }
  return offset === expected;
}

function frameAccounting(snapshot) {
  let cursor = 0;
  const problems = [];
  for (const frame of snapshot.frames) {
    const read = snapshot.reads[frame.read];
    if (frame.start !== cursor || frame.end <= frame.start) {
      problems.push('Article ' + (frame.ordinal + 1) + ' does not follow the previous byte interval.');
    }
    if (!read || frame.end <= read.start || frame.end > read.end) {
      problems.push('Article ' + (frame.ordinal + 1) + ' closes outside its reported read.');
    }
    cursor = frame.end;
  }
  return problems;
}

export function auditIntervals(snapshot, covering) {
  const issues = [];
  if (!contiguous(snapshot.reads, snapshot.bytes)) {
    issues.push('Browser byte accounting has a gap or overlap.');
  }
  issues.push(...frameAccounting(snapshot));
  if (!snapshot.server) {
    return {
      issues,
      matched: null,
      missing: null,
      unread: null,
    };
  }
  const { writes, writtenBytes } = snapshot.server;
  if (!contiguous(writes, writtenBytes)) {
    issues.push('Sender offsets have a gap or overlap.');
  }
  let missing = 0;
  let matched = 0;
  for (const read of covering) {
    missing += read.unmatched;
    for (const piece of read.pieces) {
      matched += piece.end - piece.start;
    }
  }
  if (missing > 0) {
    issues.push('Some browser bytes have no matching local write.');
  }
  const unread = writtenBytes - matched;
  if (unread > 0) {
    issues.push('Some locally written bytes were not observed by the reader.');
  }
  return { issues, matched, missing, unread };
}
