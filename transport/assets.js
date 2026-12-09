import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const roots = new Set(['desk', 'observe', 'intake', 'reading']);
const types = new Map([
  ['js', 'text/javascript; charset=utf-8'],
  ['css', 'text/css; charset=utf-8'],
  ['html', 'text/html; charset=utf-8'],
]);

export function assetPath(pathname) {
  if (pathname === '/') {
    return 'desk/index.html';
  }
  const match = /^\/([a-z]+)\/([a-z][a-z-]*\.(js|css))$/.exec(pathname);
  if (!match || !roots.has(match[1])) {
    if (pathname === '/edition/frames.js') {
      return 'edition/frames.js';
    }
    return null;
  }
  return match[1] + '/' + match[2];
}

export async function serveAsset(response, pathname, method) {
  const relative = assetPath(pathname);
  if (!relative) {
    return false;
  }
  const disk = fileURLToPath(new URL('../' + relative, import.meta.url));
  let bytes;
  try {
    bytes = await readFile(disk);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
  const extension = relative.split('.').at(-1);
  response.writeHead(200, {
    'Content-Type': types.get(extension),
    'Cache-Control': 'no-store',
    'Content-Length': bytes.byteLength,
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(method === 'HEAD' ? undefined : bytes);
  return true;
}
