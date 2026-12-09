import { createServer } from 'node:http';
import { openCatalog } from '../edition/catalog.js';
import { compileDelivery, listProfiles } from '../edition/plan.js';
import { materializeReading } from '../edition/reader.js';
import { RunShelf } from './runs.js';
import { sendDelivery } from './sender.js';
import { serveAsset } from './assets.js';

function json(response, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  response.end(body);
}

function allow(request, response, methods) {
  if (methods.includes(request.method)) {
    return true;
  }
  response.setHeader('Allow', methods.join(', '));
  json(response, 405, { message: 'Unsupported method' });
  return false;
}

function input(params, field) {
  const values = params.getAll(field);
  if (values.length !== 1 || !values[0]) {
    throw new TypeError('Expected one ' + field);
  }
  return values[0];
}

async function route(request, response, catalog, shelf) {
  const url = new URL(request.url, 'http://127.0.0.1');
  const params = url.searchParams;
  if (url.pathname === '/api/catalog') {
    if (allow(request, response, ['GET'])) {
      json(response, 200, {
        editions: catalog.list(),
        profiles: listProfiles(),
      });
    }
    return;
  }
  if (url.pathname === '/api/runs') {
    if (!allow(request, response, ['POST'])) {
      return;
    }
    const edition = catalog.get(input(params, 'edition'));
    const plan = compileDelivery(edition, input(params, 'profile'));
    const run = shelf.reserve(plan);
    json(response, 201, {
      run: run.descriptor(),
      edition: catalog.describe(edition.id),
    });
    return;
  }
  if (url.pathname === '/api/read') {
    if (!allow(request, response, ['GET'])) {
      return;
    }
    const tier = input(params, 'tier');
    const readingRequest = {
      edition: input(params, 'edition'),
      tier,
      column: params.get('column'),
    };
    if (tier === 'pair') {
      readingRequest.pair = input(params, 'pair');
      const detail = params.has('detail') ? input(params, 'detail') : 'full';
      if (!['full', 'digest'].includes(detail)) {
        throw new TypeError('Pair detail must be full or digest');
      }
      readingRequest.detailTier = detail;
    }
    const reading = materializeReading(catalog, readingRequest);
    json(response, 200, reading);
    return;
  }
  const path = /^\/api\/(stream|journal)\/([a-z0-9-]+)$/.exec(url.pathname);
  if (path) {
    if (!allow(request, response, ['GET'])) {
      return;
    }
    const run = shelf.lookup(path[2]);
    if (path[1] === 'journal') {
      json(response, 200, run.snapshot());
    } else if (run.state !== 'reserved') {
      json(response, 409, { message: 'Stream already claimed' });
    } else {
      await sendDelivery(response, run);
    }
    return;
  }
  if (!allow(request, response, ['GET', 'HEAD'])) {
    return;
  }
  if (!(await serveAsset(response, url.pathname, request.method))) {
    json(response, 404, { message: 'Unknown resource' });
  }
}

export function createDeskServer() {
  const catalog = openCatalog();
  const shelf = new RunShelf();
  return createServer((request, response) => {
    route(request, response, catalog, shelf).catch(error => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      let status = 500;
      if (error instanceof RangeError) {
        status = 404;
      } else if (error instanceof TypeError) {
        status = 400;
      } else if (error.message === 'Dispatch shelf is busy') {
        status = 503;
      }
      json(response, status, { message: error.message });
    });
  });
}

export async function listenLocal(port = 0) {
  const server = createDeskServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return {
    server,
    url: 'http://127.0.0.1:' + server.address().port,
  };
}
