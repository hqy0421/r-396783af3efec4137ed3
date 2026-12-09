const storageKey = 'streamfirst.visits.1';
const tiers = new Set(['full', 'digest', 'volume', 'pair']);

function validVisit(visit) {
  if (!visit || typeof visit.edition !== 'string' ||
      typeof visit.run !== 'string' || !tiers.has(visit.tier)) {
    return false;
  }
  if (!Number.isFinite(visit.at) || visit.at < 0 || visit.at > 8640000000000000) {
    return false;
  }
  if (visit.tier === 'volume' || visit.tier === 'pair') {
    return visit.column === null;
  }
  return typeof visit.column === 'string';
}

export class ReadingHistory {
  constructor(storage, limit = 100) {
    this.storage = storage;
    this.limit = limit;
    this.visits = [];
    this.persistent = Boolean(storage);
    if (storage) {
      try {
        const saved = JSON.parse(storage.getItem(storageKey) ?? '[]');
        if (Array.isArray(saved)) {
          this.visits = saved.filter(validVisit).slice(-limit);
        }
      } catch {
        this.persistent = false;
      }
    }
  }

  save() {
    if (this.storage) {
      try {
        this.storage.setItem(storageKey, JSON.stringify(this.visits));
        this.persistent = true;
      } catch {
        this.persistent = false;
      }
    }
  }

  record(route, at = Date.now()) {
    const visit = {
      run: route.run,
      edition: route.edition,
      column: route.column,
      tier: route.tier,
      at,
    };
    if (!validVisit(visit)) {
      throw new Error('Unrecognised reader destination');
    }
    this.visits.push(visit);
    if (this.visits.length > this.limit) {
      this.visits.splice(0, this.visits.length - this.limit);
    }
    this.save();
  }

  forEdition(edition) {
    return this.visits.filter(visit => visit.edition === edition);
  }

  visited(edition, column) {
    return this.visits.some(visit =>
      visit.edition === edition && visit.column === column
    );
  }

  forget(edition) {
    this.visits = this.visits.filter(visit => visit.edition !== edition);
    this.save();
  }
}
