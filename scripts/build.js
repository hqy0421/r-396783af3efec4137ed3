import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openCatalog } from '../edition/catalog.js';
import { listProfiles, compileDelivery } from '../edition/plan.js';

const root = new URL('../', import.meta.url);
const destination = new URL('.build/', root);
const directories = ['desk', 'edition', 'intake', 'observe', 'reading', 'samples', 'transport'];
const files = ['package.json', 'package-lock.json'];
for (const directory of directories) {
  const children = await readdir(new URL(directory, root), { withFileTypes: true });
  for (const child of children) {
    if (child.isFile()) {
      files.push(directory + '/' + child.name);
    }
  }
}
const assets = {};
for (const name of files.sort()) {
  const path = new URL(name, root);
  if (name.endsWith('.js')) {
    const check = spawnSync(process.execPath, ['--check', fileURLToPath(path)], { encoding: 'utf8' });
    if (check.status !== 0) {
      throw new Error(check.error?.message ?? check.stderr);
    }
  }
  const bytes = await readFile(path);
  assets[name] = {
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
const catalog = openCatalog();
const plans = [];
for (const edition of catalog.list()) {
  for (const profile of listProfiles()) {
    const plan = compileDelivery(catalog.get(edition.id), profile.id);
    plans.push({
      edition: edition.id,
      profile: profile.id,
      bytes: plan.bytes,
      writes: plan.steps.length,
      duration: plan.duration,
    });
  }
}
await mkdir(destination, { recursive: true });
for (const directory of directories) {
  await mkdir(new URL(directory, destination), { recursive: true });
}
for (const name of files) {
  await cp(new URL(name, root), new URL(name, destination));
}
await writeFile(new URL('delivery-build.json', destination), JSON.stringify({ assets, plans }, null, 2) + '\n');
console.log('Built ' + files.length + ' runtime files and compiled ' + plans.length + ' delivery plans.');
