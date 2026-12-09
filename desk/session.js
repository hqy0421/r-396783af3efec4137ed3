import { DispatchReceiver } from '../intake/receiver.js';
import { DeliveryTrace } from '../observe/trace.js';
import { ResourceCapture } from '../observe/resource.js';
import { ExposureWatch } from '../observe/exposure.js';
import { DispatchBook } from '../reading/book.js';

export class DeskSession {
  constructor(client, reservation, windowView, changed) {
    this.client = client;
    this.run = reservation.run;
    this.edition = reservation.edition;
    this.window = windowView;
    this.changed = changed;
    this.book = new DispatchBook(this.run, this.edition);
    this.trace = new DeliveryTrace(this.run);
    this.detached = false;
    this.receiver = new DispatchReceiver({
      client,
      run: this.run,
      edition: this.edition,
      trace: this.trace,
      onArticle: frame => this.article(frame),
      onHeaders: () => this.headers(),
      document,
    });
    this.exposure = new ExposureWatch(null, (id, sample) => this.expose(id, sample));
    this.resource = new ResourceCapture(
      client.endpoint(this.run.stream).href,
      this.trace.origin,
    );
  }

  mount() {
    this.window.reset(this.edition);
  }

  headers() {
    if (!this.detached) {
      this.book.start();
      this.changed();
    }
  }

  article(frame) {
    if (this.detached) {
      return;
    }
    this.book.arrive(frame, this.trace.elapsed());
    const element = this.window.append(frame);
    if (frame.kind === 'column') {
      this.exposure.attach(frame.column, element);
    }
    this.changed();
  }

  expose(id, sample) {
    if (this.detached) {
      return;
    }
    const { visible, ...geometry } = sample;
    if (this.book.expose(id, visible, this.trace.elapsed())) {
      this.trace.exposure(id, visible, geometry);
      this.changed();
    }
  }

  stop() {
    this.receiver.cancel();
  }

  detach() {
    this.detached = true;
    this.exposure.close();
    this.stop();
  }

  async receive() {
    const outcome = await this.receiver.start();
    this.book.finish(outcome);
    this.changed();
    const [resource, journal] = await Promise.allSettled([
      this.resource.finish(),
      this.client.journal(this.run),
    ]);
    this.trace.closeMeasurements(resource, journal);
    this.changed();
  }
}
