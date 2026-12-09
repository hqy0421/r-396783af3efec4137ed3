import test from 'node:test';
import assert from 'node:assert/strict';
import { openCatalog, EditionCatalog } from '../edition/catalog.js';
import { compileDelivery } from '../edition/plan.js';
import { materializeReading } from '../edition/reader.js';
import { HtmlFramer } from '../intake/framer.js';
import { DispatchProtocol } from '../intake/protocol.js';
import { DispatchBook } from '../reading/book.js';
import { chooseReading, ReaderNavigation } from '../reading/navigation.js';
import { columnAccess, volumeAccess, pairAccess } from '../reading/access.js';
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

const ridgeCatalogue = catalog.describe('ridge');
const ridgeRun = { id: 'ridge-run', edition: 'ridge', profile: 'narrow' };

function ridgeBook() {
  const book = new DispatchBook(ridgeRun, ridgeCatalogue);
  book.start();
  return book;
}

function arriveRidge(book, column) {
  book.arrive({ kind: 'column', column, ordinal: 1, start: 0, end: 100 }, 5);
}

test('the catalogue declares pairs of exactly two columns in card order', () => {
  assert.deepEqual(
    ridgeCatalogue.cards.map(card => [card.id, card.pair]),
    [['crossing', 'approach'], ['shelf', 'approach'], ['summit', 'bearing'], ['ledger', 'bearing']],
  );
  assert.deepEqual(catalog.pair('ridge', 'approach').map(card => card.id), ['crossing', 'shelf']);
  assert.deepEqual(catalog.pair('ridge', 'bearing').map(card => card.id), ['summit', 'ledger']);
  assert.throws(() => catalog.pair('tidal', 'approach'), RangeError);
  assert.throws(() => catalog.pair('ridge', 'missing'), RangeError);
  assert.deepEqual(catalog.describe('tidal').cards.map(card => card.pair), [null, null, null, null]);
});

test('a pair needs both columns in the window and never lends one full text', () => {
  const book = ridgeBook();
  assert.equal(pairAccess(book, 'approach').tier, null);
  arriveRidge(book, 'crossing');
  book.expose('crossing', true, 10);
  // The first member is fully readable on its own, but the pair is not yet complete.
  assert.equal(columnAccess(book, 'crossing').tier, 'full');
  const oneSided = pairAccess(book, 'approach');
  assert.equal(oneSided.tier, null);
  assert.deepEqual(oneSided.columns, ['crossing', 'shelf']);
  // Even with both members present, the pair stays closed until the second is seen.
  arriveRidge(book, 'shelf');
  assert.equal(pairAccess(book, 'approach').tier, null);
  book.expose('shelf', true, 20);
  const complete = pairAccess(book, 'approach');
  assert.equal(complete.tier, 'full');
  assert.deepEqual(complete.columns, ['crossing', 'shelf']);
});

test('an interrupted pair falls back to a digest of both columns, not one full text', () => {
  const book = ridgeBook();
  arriveRidge(book, 'summit');
  book.expose('summit', true, 10);
  // ledger never arrives; while the stream is open the pair simply waits.
  assert.equal(pairAccess(book, 'bearing').tier, null);
  book.finish({ state: 'partial', reason: 'cut mid card' });
  const fallback = pairAccess(book, 'bearing');
  assert.equal(fallback.tier, 'digest');
  assert.deepEqual(fallback.columns, ['summit', 'ledger']);
  const decision = chooseReading(book, new ReadingHistory(null), { kind: 'pair', pair: 'bearing' });
  assert.equal(decision.route.tier, 'pair');
  assert.equal(decision.route.detail, 'digest');
  assert.equal(decision.route.column, null);
});

test('paired reading materializes both members at the chosen detail tier', () => {
  const full = materializeReading(catalog, {
    edition: 'ridge', tier: 'pair', pair: 'approach', detailTier: 'full',
  });
  assert.equal(full.tier, 'pair');
  assert.equal(full.detail, 'full');
  assert.deepEqual(full.sections.map(section => section.id), ['crossing', 'shelf']);
  assert.equal(full.sections[0].paragraphs.length, 3);
  const digest = materializeReading(catalog, {
    edition: 'ridge', tier: 'pair', pair: 'bearing', detailTier: 'digest',
  });
  assert.equal(digest.detail, 'digest');
  assert.deepEqual(digest.sections.map(section => section.id), ['summit', 'ledger']);
  assert.deepEqual(digest.sections.map(section => section.paragraphs.length), [1, 1]);
  assert.deepEqual(digest.sections.map(section => section.notes.length), [0, 0]);
  assert.throws(() => materializeReading(catalog, {
    edition: 'ridge', tier: 'pair', detailTier: 'full',
  }), /Expected one pair/);
  assert.throws(() => materializeReading(catalog, {
    edition: 'ridge', tier: 'pair', pair: 'approach', detailTier: 'bogus',
  }), /full or digest/);
});

test('paired navigation opens the real two columns and rejects mismatched responses', async () => {
  const book = ridgeBook();
  arriveRidge(book, 'crossing');
  arriveRidge(book, 'shelf');
  book.expose('crossing', true, 10);
  book.expose('shelf', true, 20);
  const history = new ReadingHistory(null);
  const routes = [];
  const client = {
    async reading(route) {
      routes.push(route);
      return materializeReading(catalog, {
        edition: route.edition,
        tier: route.tier,
        column: route.column,
        pair: route.pair,
        detailTier: route.detail,
      });
    },
  };
  const navigation = new ReaderNavigation(client, history);
  const opened = await navigation.open(book, { kind: 'pair', pair: 'approach' });
  assert.equal(opened.content.tier, 'pair');
  assert.equal(opened.content.detail, 'full');
  assert.deepEqual(opened.content.sections.map(section => section.id), ['crossing', 'shelf']);
  assert.deepEqual(routes[0], {
    run: ridgeRun.id, edition: 'ridge', column: null, pair: 'approach', tier: 'pair', detail: 'full',
  });
  assert.deepEqual(history.forEdition('ridge').map(visit => [visit.tier, visit.column]), [['pair', null]]);

  const wrongMembers = new ReaderNavigation({
    async reading(route) {
      const content = await client.reading(route);
      content.sections = [content.sections[0]];
      return content;
    },
  }, new ReadingHistory(null));
  await assert.rejects(
    () => wrongMembers.open(book, { kind: 'pair', pair: 'approach' }),
    /paired columns/,
  );
  const wrongDetail = new ReaderNavigation({
    async reading(route) {
      const content = await client.reading(route);
      content.detail = 'digest';
      return content;
    },
  }, new ReadingHistory(null));
  await assert.rejects(
    () => wrongDetail.open(book, { kind: 'pair', pair: 'approach' }),
    /paired detail/,
  );
});

test('a pair cannot be read before dispatch state makes a tier available', () => {
  const book = ridgeBook();
  arriveRidge(book, 'crossing');
  arriveRidge(book, 'shelf');
  // Received but never scrolled into the reading window, and stream still open.
  assert.equal(chooseReading(book, new ReadingHistory(null), {
    kind: 'pair', pair: 'approach',
  }).route, null);
});
