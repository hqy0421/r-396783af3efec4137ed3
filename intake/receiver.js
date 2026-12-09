import { HtmlFramer } from './framer.js';
import { DispatchProtocol, parseArticle } from './protocol.js';

export class DispatchReceiver {
  constructor({ client, run, edition, trace, onArticle, onHeaders, document }) {
    this.client = client;
    this.run = run;
    this.trace = trace;
    this.onArticle = onArticle;
    this.onHeaders = onHeaders;
    this.document = document;
    this.protocol = new DispatchProtocol(edition);
    this.framer = new HtmlFramer();
    this.controller = new AbortController();
    this.state = 'created';
  }

  cancel() {
    if (this.state === 'created' || this.state === 'opening' || this.state === 'reading') {
      this.controller.abort();
    }
  }

  consume(bytes) {
    const read = this.trace.read(bytes.byteLength);
    for (const piece of this.framer.push(bytes)) {
      const frame = parseArticle(piece, this.document);
      this.protocol.admit(frame);
      this.trace.frame(frame, read.index);
      this.onArticle(frame);
    }
  }

  async start() {
    if (this.state !== 'created') {
      throw new Error('Dispatch receiver is single-use');
    }
    this.state = 'opening';
    let reader;
    let outcome;
    try {
      const response = await this.client.stream(this.run, this.controller.signal);
      this.state = 'reading';
      this.trace.headers(response.status);
      this.onHeaders();
      reader = response.body.getReader();
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) {
          break;
        }
        this.consume(chunk.value);
      }
      const tail = this.framer.close();
      outcome = {
        ...this.protocol.outcome(tail),
        ...tail,
      };
    } catch (error) {
      const cancelled = this.controller.signal.aborted;
      this.controller.abort();
      outcome = {
        state: cancelled ? 'cancelled' : 'failed',
        reason: cancelled ? 'Reader stopped this dispatch' : error.message,
        ...this.framer.close(),
      };
    } finally {
      reader?.releaseLock();
    }
    this.state = outcome.state;
    this.trace.finish(outcome);
    return outcome;
  }
}
