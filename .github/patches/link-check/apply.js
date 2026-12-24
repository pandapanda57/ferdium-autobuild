// Right-click menu of a service: "open link in browser" and "open page in browser" skipped the
// check that a normal click gets, so a link of any type could start another program. Both now use
// Ferdium's own check (web, FTP and Ferdium links). Email links stay possible for links.
// The "search with ..." item keeps its fixed https addresses and is not changed.
//
// Usage: node apply.js <path to src/webview/contextMenuBuilder.ts>
'use strict';

const fs = require('fs');

const EDITS = [
  {
    from: '        openExternalUrl(menuInfo.linkURL, true);\n',
    to: "        // Checked like a normal click; only email links skip the check (patched by ferdium-autobuild)\n        openExternalUrl(menuInfo.linkURL, /^mailto:/i.test(menuInfo.linkURL));\n",
  },
  {
    from: '          openExternalUrl(menuInfo.pageURL, true);\n',
    to: '          openExternalUrl(menuInfo.pageURL);\n',
  },
];

const count = (text, part) => text.split(part).length - 1;

try {
  const file = process.argv[2];
  if (!file) throw new Error('usage: node apply.js <src/webview/contextMenuBuilder.ts>');
  const raw = fs.readFileSync(file, 'utf8');
  const crlf = raw.includes('\r\n');
  let src = raw.replace(/\r\n/g, '\n');
  for (const { from, to } of EDITS) {
    if (count(src, from) !== 1) {
      throw new Error(`link-check: expected "${from.trim()}" exactly once, found ${count(src, from)}. Upstream changed this code: review the patch before building.`);
    }
    src = src.replace(from, () => to);
  }
  // Only the fixed search addresses may still skip the check.
  const skips = src.match(/openExternalUrl\([^;]*,\s*true\s*,?\s*\)/g) || [];
  if (skips.length !== 1 || !/^openExternalUrl\(url,/.test(skips[0])) {
    throw new Error(`link-check: unexpected calls that skip the check: ${skips.join(' | ') || 'none'}`);
  }
  fs.writeFileSync(file, crlf ? src.replace(/\n/g, '\r\n') : src);
  console.log(`Patched the right-click link check in ${file}`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
