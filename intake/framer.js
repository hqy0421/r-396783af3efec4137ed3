import { boundary } from '../edition/frames.js';

const marker = new TextEncoder().encode(boundary);
const decoder = new TextDecoder('utf-8', { fatal: true });

function prefixLengths(bytes) {
  const lengths = new Uint16Array(bytes.length);
  let previous = 0;
  for (let i = 1; i < bytes.length; i++) {
    while (previous > 0 && bytes[i] !== bytes[previous]) {
      previous = lengths[previous - 1];
    }
    if (bytes[i] === bytes[previous]) {
      previous++;
    }
    lengths[i] = previous;
  }
  return lengths;
}

const prefixes = prefixLengths(marker);

export class HtmlFramer {
  constructor(maxFrameBytes = 262144) {
    this.limit = maxFrameBytes;
    this.pending = [];
    this.size = 0;
    this.start = 0;
    this.match = 0;
    this.count = 0;
    this.closed = false;
  }

  retain(bytes) {
    if (bytes.length === 0) {
      return;
    }
    if (bytes.length + this.size > this.limit) {
      throw new RangeError('HTML frame exceeds the dispatch limit');
    }
    this.pending.push(bytes);
    this.size += bytes.length;
  }

  takeFrame() {
    const bytes = new Uint8Array(this.size);
    let cursor = 0;
    for (const slice of this.pending) {
      bytes.set(slice, cursor);
      cursor += slice.length;
    }
    const html = decoder.decode(bytes.subarray(0, bytes.length - marker.length));
    const record = {
      html,
      ordinal: this.count,
      start: this.start,
      end: this.start + bytes.length,
    };
    this.count++;
    this.start = record.end;
    this.pending = [];
    this.size = 0;
    this.match = 0;
    return record;
  }

  *push(bytes) {
    if (this.closed) {
      throw new Error('HTML receiver is closed');
    }
    let first = 0;
    for (let i = 0; i < bytes.length; i++) {
      while (this.match > 0 && marker[this.match] !== bytes[i]) {
        this.match = prefixes[this.match - 1];
      }
      if (marker[this.match] === bytes[i]) {
        this.match++;
      }
      if (this.match === marker.length) {
        this.retain(bytes.subarray(first, i + 1));
        first = i + 1;
        yield this.takeFrame();
      }
    }
    this.retain(bytes.subarray(first));
  }

  close() {
    this.closed = true;
    const trailingBytes = this.size;
    this.pending = [];
    this.size = 0;
    return {
      frames: this.count,
      committedBytes: this.start,
      trailingBytes,
    };
  }
}
