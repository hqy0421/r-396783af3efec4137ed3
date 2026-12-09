function duplicate(records) {
  return records.map(record => ({ ...record }));
}

export class DeliveryTrace {
  constructor(run, now = () => performance.now()) {
    this.run = { ...run };
    this.now = now;
    this.origin = now();
    this.header = null;
    this.reads = [];
    this.frames = [];
    this.exposures = [];
    this.actions = [];
    this.bytes = 0;
    this.outcome = null;
    this.measurementsReady = false;
    this.resource = null;
    this.server = null;
    this.ended = null;
    this.notes = [];
  }

  elapsed() {
    return Math.max(0, this.now() - this.origin);
  }

  headers(status) {
    this.header = { status, at: this.elapsed() };
  }

  read(length) {
    const record = {
      index: this.reads.length,
      start: this.bytes,
      end: this.bytes + length,
      at: this.elapsed(),
    };
    this.reads.push(record);
    this.bytes = record.end;
    return record;
  }

  frame(frame, read) {
    const record = {
      ordinal: frame.ordinal,
      kind: frame.kind,
      column: frame.column,
      start: frame.start,
      end: frame.end,
      read,
      at: this.elapsed(),
    };
    this.frames.push(record);
  }

  exposure(column, visible, geometry) {
    this.exposures.push({
      column,
      visible,
      at: this.elapsed(),
      ...geometry,
    });
  }

  visit(route) {
    this.actions.push({
      edition: route.edition,
      column: route.column,
      tier: route.tier,
      at: this.elapsed(),
    });
  }

  finish(outcome) {
    this.ended = this.elapsed();
    this.outcome = { ...outcome };
  }

  closeMeasurements(resource, journal) {
    if (resource.status === 'fulfilled') {
      this.resource = resource.value;
    } else {
      this.notes.push('Resource observation ended: ' + resource.reason.message);
    }
    if (journal.status === 'fulfilled') {
      this.server = journal.value;
      if (this.server.state === 'sending' || this.server.state === 'reserved') {
        this.notes.push('The last sender snapshot was taken before the write journal closed.');
      }
    } else {
      this.notes.push('Local journal unavailable: ' + journal.reason.message);
    }
    this.measurementsReady = true;
  }

  snapshot() {
    return {
      ...this.run,
      origin: this.origin,
      header: this.header && { ...this.header },
      elapsed: this.ended ?? this.elapsed(),
      outcome: this.outcome && { ...this.outcome },
      measurementsReady: this.measurementsReady,
      bytes: this.bytes,
      reads: duplicate(this.reads),
      frames: duplicate(this.frames),
      exposures: duplicate(this.exposures),
      actions: duplicate(this.actions),
      resource: this.resource && { ...this.resource },
      server: this.server,
      notes: [...this.notes],
    };
  }
}
