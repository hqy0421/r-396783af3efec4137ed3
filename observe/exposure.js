function measurement(entry) {
  const target = entry.target;
  const style = getComputedStyle(target);
  const rect = entry.intersectionRect;
  const visible = entry.isIntersecting &&
    rect.width > 0 && rect.height > 0 &&
    style.visibility === 'visible' &&
    style.display !== 'none' &&
    Number(style.opacity) > 0 &&
    target.isConnected;
  return {
    visible,
    ratio: entry.intersectionRatio,
    width: rect.width,
    height: rect.height,
    sampledAt: entry.time,
  };
}

export class ExposureWatch {
  constructor(root, callback) {
    this.callback = callback;
    this.columns = new Map();
    this.states = new Map();
    this.closed = false;
    this.observer = new IntersectionObserver(entries => {
      this.accept(entries);
    }, {
      root,
      threshold: [0, 0.001, 0.25, 0.5, 0.75, 1],
    });
  }

  attach(column, element) {
    if (this.closed) {
      throw new Error('Exposure watch is closed');
    }
    this.columns.set(element, column);
    this.observer.observe(element);
  }

  accept(entries) {
    if (this.closed) {
      return;
    }
    for (const entry of entries) {
      const column = this.columns.get(entry.target);
      if (!column) {
        continue;
      }
      const sample = measurement(entry);
      if (this.states.get(column) === sample.visible) {
        continue;
      }
      this.states.set(column, sample.visible);
      this.callback(column, sample);
    }
  }

  close() {
    this.closed = true;
    this.observer.disconnect();
    this.columns.clear();
    this.states.clear();
  }
}
