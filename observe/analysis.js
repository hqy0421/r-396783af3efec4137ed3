function size(range) {
  return range.end - range.start;
}

function timeBounds(records) {
  if (!records.length) {
    return { first: null, last: null, span: null };
  }
  const first = records[0].at;
  const last = records.at(-1).at;
  return { first, last, span: last - first };
}

function longestSilence(reads, header) {
  let previous = header?.at ?? 0;
  let result = null;
  for (const read of reads) {
    const duration = Math.max(0, read.at - previous);
    if (!result || duration > result.duration) {
      result = {
        duration,
        from: previous,
        to: read.at,
        byte: read.start,
        read: read.index,
      };
    }
    previous = read.at;
  }
  return result;
}

export function deliverySummary(snapshot) {
  const { reads, frames, exposures, resource } = snapshot;
  const columns = frames.filter(frame => frame.kind === 'column');
  const firstSeen = exposures.find(sample => sample.visible);
  const received = timeBounds(reads);
  const formed = timeBounds(columns);
  const silence = longestSilence(reads, snapshot.header);
  const completeBytes = frames.at(-1)?.end ?? 0;
  const throughput = received.span > 0
    ? (snapshot.bytes - size(reads[0])) * 1000 / received.span
    : null;
  return {
    byteCount: snapshot.bytes,
    readCount: reads.length,
    frameCount: frames.length,
    columnCount: columns.length,
    completeBytes,
    pendingBytes: snapshot.bytes - completeBytes,
    firstByte: received.first,
    lastByte: received.last,
    firstColumn: formed.first,
    lastColumn: formed.last,
    range: received.span,
    throughput,
    silence,
    firstSeen: firstSeen?.at ?? null,
    firstSeenColumn: firstSeen?.column ?? null,
    waitingForBody: resource?.responseStart != null && resource.request != null
      ? resource.responseStart - resource.request
      : null,
    networkBody: resource?.responseEnd != null && resource.responseStart != null
      ? resource.responseEnd - resource.responseStart
      : null,
  };
}

export function columnMilestones(snapshot, catalogue) {
  const byId = new Map();
  for (const card of catalogue.cards) {
    byId.set(card.id, {
      id: card.id,
      title: card.title,
      required: card.required,
      start: null,
      end: null,
      firstRead: null,
      lastRead: null,
      arrived: null,
      seen: null,
      visits: 0,
      firstVisit: null,
      lastTier: null,
    });
  }
  for (const frame of snapshot.frames) {
    const row = byId.get(frame.column);
    if (!row) {
      continue;
    }
    const opening = snapshot.reads.find(read => read.end > frame.start);
    row.start = frame.start;
    row.end = frame.end;
    row.firstRead = opening?.index ?? null;
    row.lastRead = frame.read;
    row.arrived = frame.at;
  }
  for (const exposure of snapshot.exposures) {
    const row = byId.get(exposure.column);
    if (row && exposure.visible && row.seen === null) {
      row.seen = exposure.at;
    }
  }
  for (const action of snapshot.actions) {
    const row = byId.get(action.column);
    if (row) {
      row.firstVisit ??= action.at;
      row.visits++;
      row.lastTier = action.tier;
    }
  }
  return Array.from(byId.values(), row => ({
    ...row,
    presentationLag: row.seen !== null && row.arrived !== null
      ? row.seen - row.arrived
      : null,
  }));
}

export function matchWrites(snapshot) {
  const writes = snapshot.server?.writes ?? [];
  const reads = snapshot.reads;
  const rows = [];
  let first = 0;
  for (const read of reads) {
    while (first < writes.length && writes[first].end <= read.start) {
      first++;
    }
    const pieces = [];
    let matched = 0;
    for (let i = first; i < writes.length && writes[i].start < read.end; i++) {
      const write = writes[i];
      const start = Math.max(read.start, write.start);
      const end = Math.min(read.end, write.end);
      pieces.push({
        write: write.index,
        part: write.part,
        start,
        end,
      });
      matched += end - start;
    }
    rows.push({
      read: read.index,
      start: read.start,
      end: read.end,
      at: read.at,
      pieces,
      unmatched: size(read) - matched,
    });
  }
  return rows;
}

export function inspectAccounting(snapshot) {
  const notes = [];
  const add = (level, subject, detail) => {
    notes.push({ level, subject, detail });
  };
  const summary = deliverySummary(snapshot);
  if (summary.pendingBytes) {
    add('notice', 'Unframed tail', summary.pendingBytes + ' bytes follow the last complete article.');
  }
  if (snapshot.server) {
    const gap = snapshot.server.writtenBytes - snapshot.bytes;
    if (gap === 0) {
      add('ok', 'Body accounting', 'All locally written bytes reached the browser reader.');
    } else {
      add('notice', 'Body accounting', 'Written minus received: ' + gap + ' bytes.');
    }
    if (snapshot.server.blockedWrites) {
      add('notice', 'Backpressure', snapshot.server.blockedWrites + ' writes waited for drain.');
    }
  }
  if (snapshot.resource) {
    if (snapshot.resource.decoded !== snapshot.bytes) {
      add('notice', 'Resource entry', 'Decoded resource size and consumed bytes differ.');
    } else {
      add('ok', 'Resource entry', 'Decoded size agrees with the fetch reader.');
    }
  }
  const merged = new Map();
  for (const frame of snapshot.frames) {
    merged.set(frame.read, (merged.get(frame.read) ?? 0) + 1);
  }
  const batches = [...merged.values()].filter(count => count > 1).length;
  if (batches) {
    add('info', 'Grouped arrival', batches + ' reads completed more than one HTML article.');
  }
  return notes;
}
