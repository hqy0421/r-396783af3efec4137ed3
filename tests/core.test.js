import test from 'node:test';
import assert from 'node:assert/strict';
import { openCatalog, EditionCatalog } from '../edition/catalog.js';
import { compileDelivery } from '../edition/plan.js';
import { materializeReading } from '../edition/reader.js';
import { HtmlFramer } from '../intake/framer.js';
import { DispatchProtocol } from '../intake/protocol.js';
import { DispatchBook } from '../reading/book.js';
import { chooseReading, ReaderNavigation } from '../reading/navigation.js';
import { columnAccess, volumeAccess } from '../reading/access.js';
import { ReadingHistory } from '../reading/history.js';
import { DeliveryTrace } from '../observe/trace.js';
import { deliverySummary, matchWrites } from '../observe/analysis.js';
import { browserWaterfall, auditIntervals } from '../observe/waterfall.js';
import { RunArchive } from '../observe/comparison.js';
import { composeReceipt } from '../observe/receipt.js';

const catalog = openCatalog();
const edition = catalog.get('tidal');
const catalogue = catalog.describe('tidal');
const run = { id: 'example', edition: edition.id, profile: 'field' };

test('published catalogue and reader share order and names across tiers', () => {
  assert.throws(() => new EditionCatalog([edition, edition]), /Duplicate/);
  assert.throws(() => catalog.get('missing'), RangeError);
  const volume = materializeReading(catalog, { edition: 'tidal', tier: 'volume' });
  assert.deepEqual(volume.sections.map(section => section.id), ['crossing', 'meadow', 'pier']);
  const digest = materializeReading(catalog, { edition: 'tidal', column: 'crossing', tier: 'digest' });
  assert.equal(digest.sections[0].paragraphs.length, 1);
  assert.equal(digest.sections[0].notes.length, 0);
});

test('byte-level framing preserves Unicode, offsets and grouped articles', () => {
  const sample = { ...edition, title: '潮汐 crossing 🧭' };
  const grouped = compileDelivery(sample, 'bundle');
  const bytes = Buffer.concat(grouped.steps.map(step => step.bytes));
  const collect = chunks => {
    const framer = new HtmlFramer();
    const articles = chunks.flatMap(chunk => [...framer.push(chunk)]);
    const tail = framer.close();
    assert.equal(tail.trailingBytes, 0);
    assert.equal(tail.committedBytes, bytes.length);
    return articles;
  };
  const single = collect([bytes]);
  const split = collect(Array.from(bytes, byte => Uint8Array.of(byte)));
  assert.deepEqual(split, single);
  assert.match(split[0].html, /潮汐 crossing 🧭/);
  assert.equal(split.length, 6);
  assert.throws(() => [...new HtmlFramer(32).push(bytes)], /exceeds/);
});

test('cut response and short sealed response have different outcomes', () => {
  const extract = compileDelivery(edition, 'extract');
  assert.equal(extract.sealed, true);
  assert.ok(!extract.steps.some(write => write.part === 'pier'));
  const plan = compileDelivery(edition, 'broken');
  const framer = new HtmlFramer();
  const articles = plan.steps.flatMap(step => [...framer.push(step.bytes)]);
  assert.equal(articles.length, 2);
  assert.ok(framer.close().trailingBytes > 0);
  const protocol = new DispatchProtocol(catalogue);
  protocol.admit({ edition: 'tidal', kind: 'cover' });
  protocol.admit({ edition: 'tidal', kind: 'column', column: 'crossing' });
  assert.throws(() => protocol.admit({ edition: 'tidal', kind: 'seal', count: 2 }), /Invalid/);
  assert.equal(protocol.outcome({ trailingBytes: 4 }).state, 'partial');
  protocol.admit({ edition: 'tidal', kind: 'seal', count: 1 });
  assert.equal(protocol.outcome({ trailingBytes: 0 }).state, 'sealed');
  assert.throws(() => protocol.admit({ edition: 'tidal', kind: 'column', column: 'meadow' }), /after/);
});

function prepareBook() {
  const book = new DispatchBook(run, catalogue);
  book.start();
  return book;
}

function arrive(book, column) {
  book.arrive({ kind: 'column', column, ordinal: 1, start: 100, end: 200 }, 5);
}

test('received, seen, fallback and collected are distinct eligibility stages', () => {
  const book = prepareBook();
  arrive(book, 'crossing');
  assert.equal(columnAccess(book, 'crossing').tier, null);
  book.expose('crossing', true, 20);
  book.expose('crossing', false, 40);
  assert.equal(columnAccess(book, 'crossing').tier, 'full');
  book.finish({ state: 'sealed', reason: 'short dispatch' });
  assert.equal(columnAccess(book, 'meadow').tier, 'digest');
  assert.equal(volumeAccess(book).ready, false);
  assert.deepEqual(volumeAccess(book).missing, ['meadow', 'pier']);
});

test('collected reading requires seal and all required exposures', () => {
  const book = prepareBook();
  for (const name of ['crossing', 'meadow', 'pier']) {
    arrive(book, name);
    book.expose(name, name !== 'pier', 20);
  }
  const history = new ReadingHistory(null);
  assert.equal(chooseReading(book, history, { kind: 'volume' }).route, null);
  book.finish({ state: 'sealed', reason: 'ok' });
  assert.equal(chooseReading(book, history, { kind: 'volume' }).route, null);
  book.expose('pier', true, 40);
  assert.equal(chooseReading(book, history, { kind: 'volume' }).route.tier, 'volume');
});

test('reader replacement records only completed visits while continue uses prior readership', async () => {
  const book = prepareBook();
  arrive(book, 'crossing');
  arrive(book, 'meadow');
  book.expose('meadow', true, 20);
  book.expose('crossing', true, 20);
  const history = new ReadingHistory(null);
  const pending = [];
  const navigation = new ReaderNavigation({
    reading(route) {
      return new Promise(resolve => {
        pending.push(() => resolve(materializeReading(catalog, route)));
      });
    },
  }, history);
  const first = navigation.open(book, { kind: 'continue' });
  const second = navigation.open(book, { kind: 'column', column: 'crossing' });
  pending[1]();
  assert.equal((await second).route.column, 'crossing');
  pending[0]();
  assert.equal(await first, null);
  assert.equal(history.forEdition('tidal').length, 1);
  assert.equal(chooseReading(book, history, { kind: 'continue' }).route.column, 'meadow');
  assert.equal(history.visited('ridge', 'crossing'), false);
});

test('offset reconciliation across differing write and read boundaries', () => {
  let now = 10;
  const trace = new DeliveryTrace(run, () => now);
  trace.headers(200);
  now = 23;
  trace.read(30);
  now = 30;
  trace.read(40);
  trace.frame({ ordinal: 0, kind: 'column', column: 'crossing', start: 0, end: 65 }, 1);
  now = 33;
  trace.finish({ state: 'partial' });
  trace.server = {
    id: run.id,
    writtenBytes: 70,
    writes: [
      { index: 0, start: 0, end: 36, part: 'crossing' },
      { index: 1, start: 36, end: 70, part: 'crossing' },
    ],
  };
  const snapshot = trace.snapshot();
  assert.equal(deliverySummary(snapshot).pendingBytes, 5);
  assert.equal(matchWrites(snapshot)[1].pieces.length, 2);
  const result = auditIntervals(snapshot, matchWrites(snapshot));
  assert.deepEqual(result, { issues: [], matched: 70, missing: 0, unread: 0 });
  assert.equal(composeReceipt(snapshot, catalogue).accounting.matched, 70);
});

test('waterfall time range includes exposures after stream close', () => {
  let now = 110;
  const trace = new DeliveryTrace(run, () => now);
  trace.headers(200);
  now = 155;
  trace.finish({ state: 'sealed' });
  now = 210;
  trace.exposure('crossing', true, { sampledAt: 205 });
  const result = browserWaterfall(trace.snapshot(), catalogue);
  const crossing = result.rows.find(row => row.id === 'crossing');
  assert.ok(result.max >= 100);
  assert.equal(crossing.events[0].from, 95);
  assert.equal(crossing.events[0].to, 100);
});

test('comparison only admits completed peer runs from the same edition', () => {
  const archive = new RunArchive();
  const old = new DeliveryTrace(run);
  assert.equal(archive.candidates(old.snapshot()).length, 0);
  old.finish({ state: 'sealed' });
  archive.retain(old, catalogue);
  const peer = new DeliveryTrace({ ...run, id: 'second', profile: 'narrow' });
  peer.finish({ state: 'partial' });
  assert.equal(archive.compare(run.id, peer.snapshot(), catalogue).after, 'narrow');
  assert.equal(archive.candidates({ ...peer.snapshot(), edition: 'ridge' }).length, 0);
});
