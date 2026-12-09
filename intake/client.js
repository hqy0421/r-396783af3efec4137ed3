async function jsonResult(response) {
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.message || 'HTTP ' + response.status);
  }
  return payload;
}

const journalDelays = [0, 25, 50, 100, 200];
const completeJournalStates = new Set(['finished', 'interrupted', 'cancelled']);

export class DeskClient {
  constructor(base = location.origin) {
    this.base = base;
  }

  endpoint(path, fields = {}) {
    const url = new URL(path, this.base);
    for (const [key, value] of Object.entries(fields)) {
      if (value !== null && value !== undefined) {
        url.searchParams.set(key, value);
      }
    }
    return url;
  }

  async catalog() {
    const response = await fetch(this.endpoint('/api/catalog'));
    return jsonResult(response);
  }

  async reserve(edition, profile, signal) {
    const url = this.endpoint('/api/runs', { edition, profile });
    return jsonResult(await fetch(url, { method: 'POST', signal }));
  }

  async stream(run, signal) {
    const url = this.endpoint(run.stream);
    const response = await fetch(url, {
      signal,
      cache: 'no-store',
    });
    if (!response.ok || response.headers.get('X-Dispatch-Id') !== run.id) {
      throw new Error('Could not open this dispatch');
    }
    if (!response.body) {
      throw new Error('Browser did not expose a readable body');
    }
    return response;
  }

  async journal(run) {
    const url = this.endpoint(run.journal);
    let latest;
    for (const delay of journalDelays) {
      if (delay > 0) {
        await new Promise(resolve => setTimeout(resolve, delay));
      }
      latest = await jsonResult(await fetch(url, { cache: 'no-store' }));
      if (latest.id !== run.id) {
        throw new Error('The write journal belongs to another dispatch');
      }
      if (completeJournalStates.has(latest.state)) {
        return latest;
      }
    }
    return latest;
  }

  async reading(route, signal) {
    const url = this.endpoint('/api/read', {
      edition: route.edition,
      column: route.column,
      tier: route.tier,
      pair: route.pair,
      detail: route.pair ? route.detail : undefined,
    });
    return jsonResult(await fetch(url, { signal }));
  }
}
