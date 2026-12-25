// Checks the packages inside a finished Ferdium (app.asar):
//   - the install tools of sqlite3 are gone (node-gyp, the tar 7 copies, and what only they use);
//   - every other package that Ferdium, or a package of Ferdium, asks for is still there.
// Needs no installed packages: it reads app.asar itself.
//
// Usage: node check.js <path to app.asar> [--list]    (--list prints what apply.js must leave out)
'use strict';

const fs = require('fs');

const asar = process.argv[2];
const fd = fs.openSync(asar, 'r');
const head = Buffer.alloc(16);
fs.readSync(fd, head, 0, 16, 0);
const json = Buffer.alloc(head.readUInt32LE(12));
fs.readSync(fd, json, 0, json.length, 16);
const base = 8 + head.readUInt32LE(4);
const header = JSON.parse(json);
const at = name => name.split('/').reduce((node, part) => node?.files?.[part], header);
const read = name => {
  const node = at(name);
  if (node.unpacked) return fs.readFileSync(`${asar}.unpacked/${name}`);
  const data = Buffer.alloc(node.size);
  if (node.size > 0) fs.readSync(fd, data, 0, node.size, base + Number(node.offset));
  return data;
};

// ---- every package folder in the app
const packages = {};
const walk = (folder, name) => {
  for (const [entry, node] of Object.entries(folder.files)) {
    if (!node.files || entry === '.bin') continue;
    const here = `${name}/${entry}`;
    if (entry.startsWith('@')) {
      walk(node, here);
      continue;
    }
    if (node.files['package.json']) packages[here] = JSON.parse(read(`${here}/package.json`));
    if (node.files.node_modules) walk(node.files.node_modules, `${here}/node_modules`);
  }
};
walk(at('node_modules'), 'node_modules');

// Finds a package the way Node.js does: from the asking folder upwards
const resolve = (from, name) => {
  for (let folder = from; ; ) {
    const candidate = folder ? `${folder}/node_modules/${name}` : `node_modules/${name}`;
    if (packages[candidate]) return candidate;
    if (!folder) return null;
    const i = folder.lastIndexOf('/node_modules/');
    folder = i < 0 ? '' : folder.slice(0, i);
  }
};

// Only used while sqlite3 is being installed or built, never while Ferdium runs
const isInstallTool = (from, name) =>
  (from === 'sqlite3' && ['tar', 'node-gyp'].includes(name)) || (from === '@mapbox/node-pre-gyp' && name === 'tar');

const reach = withTools => {
  const seen = new Set();
  const missing = [];
  const app = JSON.parse(read('package.json'));
  const todo = [['Ferdium', '', app.dependencies]];
  while (todo.length > 0) {
    const [asker, folder, wanted] = todo.pop();
    for (const name of Object.keys(wanted ?? {})) {
      if (!withTools && isInstallTool(asker, name)) continue;
      const found = resolve(folder, name);
      if (!found) {
        missing.push(`${name} (asked for by ${asker})`);
      } else if (!seen.has(found)) {
        seen.add(found);
        const { name: own, dependencies, optionalDependencies, peerDependencies } = packages[found];
        todo.push([own, found, dependencies]);
        const extra = Object.keys({ ...optionalDependencies, ...peerDependencies }).filter(n => resolve(found, n));
        todo.push([own, found, Object.fromEntries(extra.map(n => [n, '*']))]);
      }
    }
  }
  return { seen, missing };
};

const needed = reach(false);
if (process.argv[3] === '--list') {
  const tools = [...reach(true).seen].filter(name => !needed.seen.has(name)).sort();
  const top = tools.filter(name => !tools.some(other => name.startsWith(`${other}/`)));
  // A folder may only go as a whole if nothing below it is needed
  for (const name of top) if ([...needed.seen].some(n => n.startsWith(`${name}/`))) throw new Error(`${name} holds a needed package`);
  console.log(top.join('\n'));
  process.exit(0);
}

let failed = 0;
const fail = text => {
  failed++;
  console.log(`FAIL ${text}`);
};
const left = [...reach(true).seen].filter(name => !needed.seen.has(name));
if (left.length > 0) fail(`install tools are still in the app: ${left.join(', ')}`);
const oldTar = Object.keys(packages).filter(name => packages[name].name === 'tar' && !packages[name].version.startsWith('8.'));
if (oldTar.length > 0) fail(`old tar in the app: ${oldTar.join(', ')}`);
for (const name of needed.missing) fail(`a needed package is missing: ${name}`);
console.log(`${Object.keys(packages).length} packages in the app, ${needed.seen.size} needed, ${needed.missing.length} missing, ${left.length} install tools left`);
process.exit(failed > 0 ? 1 : 0);
