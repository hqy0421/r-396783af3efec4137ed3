import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const terminalStates = new Set(['finished', 'interrupted', 'cancelled']);

export class DeliveryRun {
  constructor(plan, now = () => performance.now()) {
    this.id = randomUUID();
    this.plan = plan;
    this.now = now;
    this.created = now();
    this.started = null;
    this.ended = null;
    this.state = 'reserved';
    this.writes = [];
    this.bytes = 0;
    this.blocked = 0;
    this.reason = null;
  }

  begin() {
    if (this.state !== 'reserved') {
      throw new Error('A dispatch stream can be opened only once');
    }
    this.started = this.now();
    this.state = 'sending';
  }

  append(step, backedUp) {
    if (this.state !== 'sending' || step.start !== this.bytes) {
      throw new Error('Write outside active dispatch');
    }
    const at = this.now() - this.started;
    this.bytes = step.end;
    if (backedUp) {
      this.blocked += 1;
    }
    this.writes.push({
      index: step.index,
      part: step.part,
      kind: step.kind,
      start: step.start,
      end: step.end,
      scheduled: step.scheduled,
      at,
      final: step.final,
      backedUp,
    });
  }

  finish(state, reason = null) {
    if (terminalStates.has(this.state)) {
      return;
    }
    if (!terminalStates.has(state)) {
      throw new Error('Unknown dispatch outcome');
    }
    this.ended = this.now();
    this.state = state;
    this.reason = reason;
  }

  descriptor() {
    return {
      id: this.id,
      edition: this.plan.edition,
      profile: this.plan.profile,
      stream: '/api/stream/' + this.id,
      journal: '/api/journal/' + this.id,
    };
  }

  snapshot() {
    const first = this.writes[0];
    const last = this.writes.at(-1);
    return {
      ...this.descriptor(),
      state: this.state,
      reason: this.reason,
      expectedBytes: this.plan.bytes,
      writtenBytes: this.bytes,
      plannedWrites: this.plan.steps.length,
      actualWrites: this.writes.length,
      blockedWrites: this.blocked,
      firstWrite: first?.at ?? null,
      lastWrite: last?.at ?? null,
      elapsed: this.started === null ? null : (this.ended ?? this.now()) - this.started,
      writes: this.writes.map(write => ({ ...write })),
    };
  }
}

export class RunShelf {
  constructor(capacity = 64, now = () => performance.now()) {
    this.capacity = capacity;
    this.now = now;
    this.runs = new Map();
  }

  reserve(plan) {
    if (this.runs.size >= this.capacity) {
      const eviction = [...this.runs.values()].find(run =>
        terminalStates.has(run.state) ||
        (run.state === 'reserved' && this.now() - run.created > 30000)
      );
      if (!eviction) {
        throw new Error('Dispatch shelf is busy');
      }
      this.runs.delete(eviction.id);
    }
    const run = new DeliveryRun(plan, this.now);
    this.runs.set(run.id, run);
    return run;
  }

  lookup(id) {
    const run = this.runs.get(id);
    if (!run) {
      throw new RangeError('Dispatch is no longer on the shelf');
    }
    return run;
  }
}
