function summarize(entry, origin) {
  const relative = instant => instant > 0 ? instant - origin : null;
  return {
    name: entry.name,
    initiator: entry.initiatorType,
    protocol: entry.nextHopProtocol,
    start: relative(entry.startTime),
    request: relative(entry.requestStart),
    responseStart: relative(entry.responseStart),
    responseEnd: relative(entry.responseEnd),
    duration: entry.duration,
    encoded: entry.encodedBodySize,
    decoded: entry.decodedBodySize,
    transferred: entry.transferSize,
    status: entry.responseStatus ?? null,
  };
}

export class ResourceCapture {
  constructor(url, origin) {
    this.url = url;
    this.origin = origin;
    this.match = null;
    this.waiter = null;
    this.observer = new PerformanceObserver(list => {
      this.record(list.getEntries());
    });
    this.observer.observe({ type: 'resource', buffered: true });
  }

  record(entries) {
    const entry = entries.find(item =>
      item.name === this.url && item.initiatorType === 'fetch' &&
      item.startTime >= this.origin
    );
    if (entry) {
      this.match = summarize(entry, this.origin);
      this.waiter?.();
    }
  }

  async finish(timeout = 400) {
    let timer;
    try {
      this.record(performance.getEntriesByName(this.url, 'resource'));
      if (!this.match) {
        await new Promise(resolve => {
          this.waiter = resolve;
          timer = setTimeout(resolve, timeout);
        });
        this.record(this.observer.takeRecords());
      }
      return this.match;
    } finally {
      clearTimeout(timer);
      this.waiter = null;
      this.observer.disconnect();
    }
  }
}
