// The build uses a fixed list of npm packages: pnpm-lock.yaml in this folder. Only Electron (and
// node-abi, a table of Electron versions) may be newer than the list. pnpm writes those two into
// the list; this script then compares it with the fixed one and stops the build if anything else
// changed: another version, another checksum, an extra package, or another setting.
// Packages that only Electron's own installer needs may change together with Electron.
//
// Usage: node check.js <fixed list> <list after pnpm>
'use strict';

const fs = require('fs');

const FREE = ['electron', 'node-abi'];

function parse(file) {
  let text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  // Other entries name the Electron version they belong to: "2.1.2(electron@45.8.2)" or, under
  // "dependencies", "electron: 45.8.2"
  const version = '\\d+\\.\\d+\\.\\d+(?:-[\\w.]+)?';
  for (const name of FREE) {
    text = text
      .replace(new RegExp(`(^|[\\s'(])${name}@${version}`, 'gm'), `$1${name}@NEWEST`)
      .replace(new RegExp(`^( {6}${name}: )${version}`, 'gm'), '$1NEWEST');
  }
  const sections = { top: [] };
  let current = 'top';
  for (const line of text.split('\n')) {
    const start = /^([a-z]\w*):/i.exec(line);
    if (start) current = start[1];
    (sections[current] ??= []).push(line);
  }
  for (const name of ['importers', 'packages', 'snapshots']) if (!sections[name]) throw new Error(`${file}: no "${name}" part, unknown format`);
  const entries = lines => {
    const map = new Map();
    let key = null;
    for (const line of lines.slice(1)) {
      const start = /^ {2}(\S.*?):(?: (.*))?$/.exec(line);
      if (start) {
        key = start[1].replace(/^'(.*)'$/, '$1');
        if (map.has(key)) throw new Error(`${file}: ${key} is listed twice`);
        map.set(key, start[2] ? [start[2]] : []);
      } else if (line.trim() !== '') {
        if (key === null) throw new Error(`${file}: unexpected line: ${line}`);
        map.get(key).push(line);
      }
    }
    return map;
  };
  const packages = entries(sections.packages);
  const snapshots = entries(sections.snapshots);
  // Everything else must stay the same to the letter, except the two free versions
  const rest = [];
  for (const [name, lines] of Object.entries(sections)) {
    if (name === 'packages' || name === 'snapshots') continue;
    for (let i = 0; i < lines.length; i++) {
      if (name === 'overrides' && /^ {2}node-abi: \d+\.\d+\.\d+$/.test(lines[i])) continue;
      if (name === 'importers' && lines[i] === '      electron:') {
        i += 2; // "specifier" and "version"
        continue;
      }
      if (lines[i] !== '') rest.push(`${name}: ${lines[i]}`);
    }
  }
  return { packages, snapshots, rest };
}

// What a package asks for: "name: version" lines under dependencies and optionalDependencies
function wants(lines) {
  const list = [];
  let on = false;
  for (const line of lines ?? []) {
    if (/^ {4}\S/.test(line)) on = /^ {4}(optionalDependencies|dependencies):$/.test(line);
    else if (on) {
      const m = /^ {6}'?(@?[^':]+)'?: (\S+)$/.exec(line);
      // An alias names the real package itself: "wrap-ansi-cjs: wrap-ansi@7.0.0"
      if (m) list.push(/^@?[\w.-]+(\/[\w.-]+)?@/.test(m[2]) ? m[2] : `${m[1]}@${m[2]}`);
    }
  }
  return list;
}
function reachable({ snapshots }, roots, skip) {
  const seen = new Set();
  const todo = [...roots];
  while (todo.length > 0) {
    const key = todo.pop();
    if (seen.has(key) || skip.has(key) || !snapshots.has(key)) continue;
    seen.add(key);
    todo.push(...wants(snapshots.get(key)));
  }
  return seen;
}
const bare = key => key.replace(/\(.*$/, '');

try {
  const [fixed, now] = process.argv.slice(2).map(parse);
  const problems = [];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // Packages that nobody but Electron needs: not reachable from Ferdium's own list without it
  const free = new Set([...now.snapshots.keys()].filter(key => FREE.some(name => bare(key) === `${name}@NEWEST`)));
  const roots = [];
  for (let i = 0; i < now.rest.length; i++) {
    const name = /^importers: {7}'?(@?[^':]+)'?:$/.exec(now.rest[i]);
    const version = /^importers: {9}version: (\S+)$/.exec(now.rest[i + 2] ?? '');
    if (name && version) roots.push(`${name[1]}@${version[1]}`);
  }
  const others = reachable(now, roots, free);
  const electronOnly = new Set([...reachable(now, free, new Set())].filter(key => !others.has(key)).map(bare));
  if (roots.length < 100 || others.size < 1000) throw new Error(`only ${roots.length} own and ${others.size} further packages found: unknown format`);

  const changed = [];
  for (const part of ['packages', 'snapshots']) {
    for (const [key, lines] of now[part]) {
      const before = fixed[part].get(key);
      if (before && same(before, lines)) continue;
      const name = bare(key);
      if (FREE.some(f => name === `${f}@NEWEST`)) continue;
      if (!before && electronOnly.has(name)) {
        changed.push(name);
        continue;
      }
      problems.push(before ? `changed: ${key}` : `new: ${key}`);
    }
  }
  const removed = [...fixed.packages.keys()].filter(key => !now.packages.has(key));
  const before = new Set(fixed.rest);
  const after = new Set(now.rest);
  for (const line of now.rest) if (!before.has(line)) problems.push(`other text: ${line.trim()}`);
  for (const line of fixed.rest) if (!after.has(line)) problems.push(`text gone: ${line.trim()}`);
  if (problems.length === 0 && !same(fixed.rest, now.rest)) problems.push('the other parts of the list have another order');

  const extra = [...new Set(changed)];
  console.log(`${now.packages.size} packages; fixed list: ${fixed.packages.size}`);
  if (extra.length > 0) console.log(`only for Electron's installer: ${extra.join(', ')}`);
  if (removed.length > 0) console.log(`no longer needed: ${removed.join(', ')}`);
  if (problems.length > 0) {
    const unique = [...new Set(problems)];
    console.log(unique.slice(0, 40).join('\n'));
    console.error(`${unique.length} changes to the fixed package list. Review them, then update pnpm-lock.yaml in .github/patches/package-list.`);
    process.exit(1);
  }
  console.log('Package list: only Electron and node-abi may differ, and nothing else does');
} catch (error) {
  console.error(`package-list: ${error.message}`);
  process.exit(1);
}
