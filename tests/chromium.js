import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { listenLocal } from '../transport/server.js';

const executable = [
  process.env.STREAMFIRST_CHROMIUM,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(path => path && existsSync(path));
assert.ok(executable, 'Set STREAMFIRST_CHROMIUM to a local Chromium binary');

async function until(read, description, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await read();
    if (value) {
      return value;
    }
    await delay(25);
  }
  throw new Error('Timed out waiting for ' + description);
}

class Debugger {
  constructor(socket) {
    this.socket = socket;
    this.next = 0;
    this.pending = new Map();
    this.requests = [];
    this.exceptions = [];
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      const reply = this.pending.get(message.id);
      if (reply) {
        this.pending.delete(message.id);
        clearTimeout(reply.timeout);
        if (message.error) {
          reply.reject(new Error(message.error.message));
        } else {
          reply.resolve(message.result);
        }
      } else if (message.method === 'Network.requestWillBeSent') {
        this.requests.push(message.params.request.url);
      } else if (message.method === 'Runtime.exceptionThrown') {
        this.exceptions.push(message.params.exceptionDetails.text);
      }
    });
    socket.addEventListener('close', () => {
      for (const reply of this.pending.values()) {
        clearTimeout(reply.timeout);
        reply.reject(new Error('Chromium closed the debugger'));
      }
      this.pending.clear();
    });
  }

  command(method, params = {}) {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Chromium did not answer ' + method));
      }, 9000);
      this.pending.set(id, { resolve, reject, timeout });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async show(expression) {
    const { result, exceptionDetails } = await this.command('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    }
    return result.value;
  }
}

async function openDebugger(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  return new Debugger(socket);
}

const scratchBase = resolve('.browser-run');
await mkdir(scratchBase, { recursive: true });
const scratch = await mkdtemp(join(scratchBase, 'profile-'));
const app = await listenLocal();
const browser = spawn(executable, [
  '--headless=new',
  '--disable-background-networking',
  '--disable-component-update',
  '--no-first-run',
  '--no-default-browser-check',
  '--remote-debugging-port=0',
  '--remote-debugging-address=127.0.0.1',
  '--user-data-dir=' + scratch,
  'about:blank',
], { stdio: 'ignore', windowsHide: true });

function waitInPage(debug, condition, description) {
  return until(() => debug.show(condition), description);
}

async function phase(debug, name) {
  await waitInPage(debug,
    "document.querySelector('#status').textContent.startsWith(" + JSON.stringify(name + ' ·') + ")",
    name + ' dispatch');
}

async function start(debug, profile) {
  await debug.show(`
    window.previousCover = document.querySelector('#window [data-kind=cover]');
    document.querySelector('#profile').value = ${JSON.stringify(profile)};
    document.querySelector('#profile').dispatchEvent(new Event('change'));
    document.querySelector('#controls').requestSubmit();
  `);
  await waitInPage(debug,
    "document.querySelector('#window [data-kind=cover]') && document.querySelector('#window [data-kind=cover]') !== window.previousCover",
    'new cover');
}

function selector(column, action) {
  return '#index [data-column=' + column + '] [data-action=' + action + ']';
}

async function action(debug, css) {
  const query = 'document.querySelector(' + JSON.stringify(css) + ')';
  await waitInPage(debug, query + ' && !' + query + '.disabled', css + ' enabled');
  await debug.show(query + '.click()');
}

async function tier(debug, reading, column) {
  await waitInPage(debug,
    "document.querySelector('#reader').open && document.querySelector('#reader').dataset.tier === " +
    JSON.stringify(reading),
    reading + ' reading dialog');
  if (column) {
    const rendered = await debug.show("document.querySelector('#reader-body article').dataset.column");
    assert.equal(rendered, column);
  }
}

async function closeReading(debug) {
  await action(debug, '#return');
  await waitInPage(debug, "!document.querySelector('#reader').open", 'return to desk');
}

async function receipt(debug, profile) {
  await debug.show("document.querySelector('#diagnostics').open = true");
  await waitInPage(debug,
    "!!document.querySelector('#measurements [data-focus=measurement-view]')",
    'measurements section');
  const view = "document.querySelector('#measurements [data-focus=measurement-view]')";
  await debug.show(view + ".value = 'reads'; " + view + ".dispatchEvent(new Event('change'))");
  await waitInPage(debug,
    "Array.from(document.querySelectorAll('#measurements caption')).some(node => node.textContent.includes('sender opening the stream'))",
    'the current sender journal');
  await action(debug, '#measurements [data-focus=save-receipt]');
  const filename = await until(async () => {
    const names = await readdir(scratch);
    return names.find(name => name.startsWith('tidal-' + profile + '-') && name.endsWith('-dispatch.json'));
  }, 'saved ' + profile + ' receipt');
  return JSON.parse(await readFile(join(scratch, filename), 'utf8'));
}

async function narrowCase(debug) {
  await start(debug, 'narrow');
  await waitInPage(debug, "document.querySelector('#index [data-column=crossing]').dataset.tier === 'full'",
    'the first column is visible and available before the seal');
  const progressive = await debug.show(`({
    phase: document.querySelector('#status').textContent.split(' · ')[0],
    rendered: document.querySelectorAll('#window [data-kind=column]').length,
    sealed: !!document.querySelector('#window [data-kind=seal]'),
    collectedDisabled: document.querySelector('#volume').disabled,
  })`);
  assert.equal(progressive.phase, 'reading');
  assert.equal(progressive.sealed, false);
  assert.equal(progressive.collectedDisabled, true);
  await action(debug, selector('crossing', 'open'));
  await tier(debug, 'full', 'crossing');
  await closeReading(debug);
  await phase(debug, 'sealed');
  assert.equal(await debug.show("document.querySelector('#index [data-column=pier]').dataset.tier"), 'waiting');
  for (const column of ['meadow', 'pier']) {
    await debug.show(`
      if (document.querySelector('#index [data-column=${column}]').dataset.tier === 'waiting') {
        document.querySelector(${JSON.stringify(selector(column, 'open'))}).click();
      }
    `);
    await waitInPage(debug,
      "document.querySelector('#index [data-column=" + column + "]').dataset.tier === 'full'",
      column + ' after scrolling the actual document');
  }
  await action(debug, '#next');
  await tier(debug, 'full', 'meadow');
  await closeReading(debug);
  await action(debug, '#volume');
  await tier(debug, 'volume');
  assert.deepEqual(await debug.show("[...document.querySelectorAll('#reader-body article')].map(n=>n.dataset.column)"),
    ['crossing', 'meadow', 'pier']);
  await closeReading(debug);
  const saved = await receipt(debug, 'narrow');
  const first = saved.browser.milestones[0];
  assert.ok(first.firstRead < first.lastRead);
  assert.ok(first.arrived <= first.seen);
  assert.ok(first.seen <= first.firstVisit);
  assert.ok(first.firstVisit < saved.browser.elapsed);
  assert.equal(saved.browser.resource.protocol, 'http/1.1');
  assert.ok(saved.browser.resource.responseStart < saved.browser.resource.responseEnd);
  assert.equal(saved.browser.bytes, saved.sender.writtenBytes);
  assert.equal(saved.browser.resource.decoded, saved.browser.bytes);
  return { progressive, saved };
}

async function groupedCase(debug) {
  await start(debug, 'bundle');
  await phase(debug, 'sealed');
  const saved = await receipt(debug, 'bundle');
  const byRead = saved.browser.frames.map(frame => frame.read);
  assert.ok(new Set(byRead).size < byRead.length);
  assert.equal(saved.sender.writes.length, 2);
  return { saved };
}

async function incompleteCase(debug, profile, expected, exposed) {
  await start(debug, profile);
  await phase(debug, expected);
  const rows = await debug.show("[...document.querySelectorAll('#index .index-row')].map(n=>[n.dataset.column,n.dataset.tier])");
  assert.equal(rows.find(([column]) => column === exposed)[1], 'digest');
  assert.equal(await debug.show("document.querySelector('#volume').disabled"), true);
  await action(debug, selector(exposed, 'open'));
  await tier(debug, 'digest', exposed);
  await closeReading(debug);
  const saved = await receipt(debug, profile);
  assert.equal(saved.browser.outcome.state, expected);
  assert.equal(saved.browser.outcome.trailingBytes > 0, profile === 'broken');
  return { rows, saved };
}

async function cancelledCase(debug) {
  await start(debug, 'field');
  await action(debug, '#stop');
  await phase(debug, 'cancelled');
  const saved = await receipt(debug, 'field');
  assert.equal(saved.browser.outcome.state, 'cancelled');
  assert.equal(saved.sender.state, 'cancelled');
  assert.ok(saved.sender.writtenBytes < saved.sender.expectedBytes);
  return { saved };
}

let debug;
try {
  const portFile = await until(async () => {
    try {
      return await readFile(join(scratch, 'DevToolsActivePort'), 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
      return null;
    }
  }, 'Chromium debugging port');
  const port = portFile.split('\n')[0].trim();
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  debug = await openDebugger(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  const version = await debug.command('Browser.getVersion');
  await debug.command('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: scratch });
  await debug.command('Network.enable');
  await debug.command('Runtime.enable');
  await debug.command('Emulation.setDeviceMetricsOverride', {
    width: 1280, height: 900, deviceScaleFactor: 1, mobile: false,
  });
  await debug.command('Page.navigate', { url: app.url });
  await waitInPage(debug, "document.querySelector('#start') && !document.querySelector('#start').disabled", 'desk controls');
  const narrow = await narrowCase(debug);
  const bundle = await groupedCase(debug);
  const extract = await incompleteCase(debug, 'extract', 'sealed', 'pier');
  const broken = await incompleteCase(debug, 'broken', 'partial', 'meadow');
  const cancelled = await cancelledCase(debug);
  const requestedReadings = debug.requests.filter(url => new URL(url).pathname === '/api/read').map(url => {
    const query = new URL(url).searchParams;
    return { edition: query.get('edition'), column: query.get('column'), tier: query.get('tier') };
  });
  assert.deepEqual(requestedReadings.map(read => [read.column, read.tier]), [
    ['crossing', 'full'], ['meadow', 'full'], [null, 'volume'], ['pier', 'digest'], ['meadow', 'digest'],
  ]);
  assert.deepEqual(debug.exceptions, []);
  const evidence = {
    chromium: version.product,
    userAgent: version.userAgent,
    origin: app.url,
    measuredAt: new Date().toISOString(),
    cases: { narrow, bundle, extract, broken, cancelled },
    requestedReadings,
  };
  const evidencePath = process.env.STREAMFIRST_EVIDENCE || join(scratchBase, 'evidence.json');
  await writeFile(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`${version.product}: 5 scenarios passed. Browser receipts written to ${evidencePath}.`);
} finally {
  debug?.socket.close();
  app.server.close();
  app.server.closeAllConnections();
  if (browser.exitCode === null) {
    browser.kill();
  }
  try {
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
  } catch (error) {
    console.warn('Browser profile cleanup: ' + error.message);
  }
}
