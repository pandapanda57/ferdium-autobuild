// Locks Ferdium's own window, the only one that runs without Chromium's sandbox:
//   1. it can only show Ferdium's own page (src/electron/ownWindowGuard.ts);
//   2. it only runs the two scripts that are written in index.html, recognised by their SHA-256.
//      Scripts that get in any other way (injected HTML, eval) are refused by Chromium.
// Ferdium's own modules are loaded by Node.js (require), which this rule does not touch.
//
// Every edit must match the official code exactly once; otherwise the build stops.
// Apply after service-sandbox.
//
// Usage: node apply.js <path to the Ferdium checkout>
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const once = (file, text, from, to) => {
  const n = text.split(from).length - 1;
  if (n !== 1) throw new Error(`${file}: expected this code exactly once, found ${n}:\n${from}`);
  return text.replace(from, () => to);
};

try {
  const root = process.argv[2];
  if (!root) throw new Error('usage: node apply.js <ferdium checkout>');
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');
  const lf = text => text.replace(/\r\n/g, '\n');
  const out = {};

  // ---- src/index.ts
  let file = 'src/index.ts';
  let text = lf(read(file));
  text = once(
    file,
    text,
    "import { attachServiceContextMenu } from './electron/serviceContextMenu';\n",
    "import { attachServiceContextMenu } from './electron/serviceContextMenu';\nimport { lockOwnWindows } from './electron/ownWindowGuard';\n",
  );
  text = once(
    file,
    text,
    '  // Create the browser window.\n',
    '  // Only the own page in own windows (patched by ferdium-autobuild, see .github/patches/own-window)\n  lockOwnWindows();\n\n  // Create the browser window.\n',
  );
  out[file] = text;

  // ---- src/index.html
  file = 'src/index.html';
  let html = lf(read(file));
  if (/content-security-policy/i.test(html)) throw new Error(`${file} already has a content policy: review this patch`);
  const tags = html.match(/<script\b[^>]*>/gi) ?? [];
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
  if (scripts.length !== 2 || tags.length !== 2) throw new Error(`${file}: expected two scripts without attributes, found ${tags.join(' ')}`);
  if (/\son\w+\s*=/i.test(html.replace(/<script>[\s\S]*?<\/script>/g, ''))) throw new Error(`${file}: a tag has a script in an attribute`);
  // Browsers read the file with LF line ends, whatever is on disk
  const hashes = scripts.map(script => `'sha256-${crypto.createHash('sha256').update(script).digest('base64')}'`);
  const policy = `script-src ${hashes.join(' ')}; worker-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'`;
  html = once(file, html, '    <meta charset="UTF-8" />\n', `    <meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />\n`);
  out[file] = html;

  const added = 'src/electron/ownWindowGuard.ts';
  if (fs.existsSync(path.join(root, added))) throw new Error(`${added} already exists in Ferdium`);
  out[added] = fs.readFileSync(path.join(__dirname, 'files', added), 'utf8');

  // Nothing is written before everything has matched
  for (const [name, content] of Object.entries(out)) fs.writeFileSync(path.join(root, name), content);
  console.log(`Own window locked: only its own page, only ${hashes.length} known scripts`);
} catch (error) {
  console.error(`own-window: ${error.message}\nUpstream changed this code: review the patch before building.`);
  process.exit(1);
}
