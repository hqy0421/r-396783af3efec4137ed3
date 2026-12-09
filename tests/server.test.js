import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { listenLocal } from '../transport/server.js';

async function local(t) {
  const app = await listenLocal();
  t.after(() => {
    app.server.close();
    app.server.closeAllConnections();
  });
  return path => app.url + path;
}

async function reserve(url, profile) {
  const response = await fetch(url('/api/runs?edition=tidal&profile=' + profile), { method: 'POST' });
  assert.equal(response.status, 201);
  return (await response.json()).run;
}

test('the installed desk and API are available on loopback', async t => {
  const url = await local(t);
  const page = await fetch(url('/'));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Dispatch desk/);
  const asset = await fetch(url('/desk/app.js'), { method: 'HEAD' });
  assert.match(asset.headers.get('content-type'), /javascript/);
  const catalog = await fetch(url('/api/catalog'));
  assert.equal((await catalog.json()).profiles.length, 5);
  const reading = await fetch(url('/api/read?edition=tidal&tier=full&column=crossing'));
  assert.equal((await reading.json()).sections[0].id, 'crossing');
});

test('paired reading returns both columns together at full or digest detail', async t => {
  const url = await local(t);
  const full = await fetch(url('/api/read?edition=ridge&tier=pair&pair=approach&detail=full'));
  assert.equal(full.status, 200);
  const fullBody = await full.json();
  assert.equal(fullBody.tier, 'pair');
  assert.equal(fullBody.detail, 'full');
  assert.deepEqual(fullBody.sections.map(section => section.id), ['crossing', 'shelf']);
  assert.equal(fullBody.sections[0].paragraphs.length, 3);

  const digest = await fetch(url('/api/read?edition=ridge&tier=pair&pair=bearing&detail=digest'));
  const digestBody = await digest.json();
  assert.equal(digestBody.detail, 'digest');
  assert.deepEqual(digestBody.sections.map(section => section.id), ['summit', 'ledger']);
  assert.deepEqual(digestBody.sections.map(section => section.paragraphs.length), [1, 1]);

  const defaultDetail = await fetch(url('/api/read?edition=ridge&tier=pair&pair=approach'));
  assert.equal((await defaultDetail.json()).detail, 'full');
});

test('paired reading rejects unknown pairs, editions and invalid detail', async t => {
  const url = await local(t);
  assert.equal((await fetch(url('/api/read?edition=ridge&tier=pair&pair=unknown&detail=full'))).status, 404);
  assert.equal((await fetch(url('/api/read?edition=tidal&tier=pair&pair=approach&detail=full'))).status, 404);
  const badDetail = await fetch(url('/api/read?edition=ridge&tier=pair&pair=approach&detail=bogus'));
  assert.equal(badDetail.status, 400);
  const missingPair = await fetch(url('/api/read?edition=ridge&tier=pair&detail=full'));
  assert.equal(missingPair.status, 400);
});

test('a progressive dispatch is single-use and strictly accounts writes', async t => {
  const url = await local(t);
  const run = await reserve(url, 'bundle');
  const stream = await fetch(url(run.stream));
  const reader = stream.body.getReader();
  let data = await reader.read();
  assert.ok(!data.done);
  assert.equal((await fetch(url(run.stream))).status, 409);
  let bytes = 0;
  while (!data.done) {
    bytes += data.value.length;
    data = await reader.read();
  }
  const journal = await (await fetch(url(run.journal))).json();
  assert.equal(journal.state, 'finished');
  assert.equal(journal.actualWrites, 2);
  assert.equal(journal.writtenBytes, bytes);
});

test('cancelling an open response ends only its run', async t => {
  const url = await local(t);
  const narrow = await reserve(url, 'narrow');
  const other = await reserve(url, 'broken');
  const response = await fetch(url(narrow.stream));
  await response.body.cancel();
  for (let attempt = 0; attempt < 50; attempt++) {
    const state = await (await (await fetch(url(narrow.journal))).json()).state;
    if (state === 'cancelled') {
      break;
    }
    assert.ok(attempt < 49, 'sender observed the disconnection');
    await delay(20);
  }
  const second = await fetch(url(other.stream));
  const html = await second.text();
  assert.match(html, /data-kind="cover"/);
  assert.doesNotMatch(html, /data-kind="seal"/);
  const journal = await (await fetch(url(other.journal))).json();
  assert.equal(journal.state, 'interrupted');
});
