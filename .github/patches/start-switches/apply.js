// Ferdium refuses to start with switches that let another program control it or that turn off
// protections. Apply after service-sandbox: this must stay the first import of src/index.ts.
//
// Usage: node apply.js <path to the Ferdium checkout>
'use strict';

const fs = require('fs');
const path = require('path');

const FIRST = "import './electron/startSwitchGuard';\n";
const NEXT = "// First import: checks who sends a message, for every listener registered after it\n";

try {
  const root = process.argv[2];
  if (!root) throw new Error('usage: node apply.js <ferdium checkout>');
  const index = path.join(root, 'src/index.ts');
  const raw = fs.readFileSync(index, 'utf8');
  let text = raw.replace(/\r\n/g, '\n');
  if (text.split(NEXT).length !== 2) throw new Error('src/index.ts: the message check of service-sandbox was not found exactly once');
  text = text.replace(NEXT, () => `// Very first: refuses dangerous start switches (patched by ferdium-autobuild, see\n// .github/patches/start-switches)\n${FIRST}\n${NEXT.replace('First import', 'Second import')}`);
  // Nothing may be loaded before it
  const firstImport = text.match(/^(?:import\b.*|.*\brequire\(.*)$/m)[0];
  if (`${firstImport}\n` !== FIRST) throw new Error(`src/index.ts: something is loaded before the start switch check: ${firstImport}`);
  // Ferdium's own switches: a new one upstream must be added to the list first
  const known = ['--reset-window', '--quit', '--devtools'];
  const own = [...new Set(text.match(/--[a-z][a-z-]+(?=['"`])/g) ?? [])];
  const unknown = own.filter(name => !known.includes(name));
  if (unknown.length > 0) throw new Error(`src/index.ts uses switches that are not in the allowed list: ${unknown.join(' ')}`);
  const added = path.join(__dirname, 'files/src/electron');
  for (const name of fs.readdirSync(added)) {
    const target = path.join(root, 'src/electron', name);
    if (fs.existsSync(target)) throw new Error(`${name} already exists in Ferdium`);
    fs.copyFileSync(path.join(added, name), target);
  }
  fs.writeFileSync(index, raw.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text);
  console.log('Ferdium refuses dangerous start switches');
} catch (error) {
  console.error(`start-switches: ${error.message}\nReview the patch before building.`);
  process.exit(1);
}
