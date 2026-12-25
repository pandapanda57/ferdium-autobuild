// Tests the list of allowed start switches with the real code.
// Usage: node test.js <path to startSwitches.ts>
'use strict';

const fs = require('fs');
const { stripTypeScriptTypes } = require('module');

const source = stripTypeScriptTypes(fs.readFileSync(process.argv[2], 'utf8')).replace('export const', 'const');
const find = new Function(`${source}\nreturn findRefusedSwitches;`)();
let failed = 0;
const eq = (args, want) => {
  const got = find(args);
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  failed++;
  console.log(`FAIL ${JSON.stringify(args)}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`);
};

// Accepted: every way in which Ferdium, its installer and Windows start it
const fine = [[], [''], ['--updated'], ['-Embedding'], ['/Embedding'], ['-embedding'], ['--reset-window'], ['--quit'], ['--devtools'],
  ['ferdium://settings/app'], ['ferdium://a--no-sandbox/b'], ['C:\\folder\\file.txt'], ['--updated', 'ferdium://x']];
for (const args of fine) eq(args, []);

// Refused: remote control, weaker protection, and every way in which Chrome reads a switch
const bad = ['remote-debugging-port', 'remote-debugging-pipe', 'remote-allow-origins', 'no-sandbox', 'disable-web-security', 'proxy-server',
  'proxy-pac-url', 'host-resolver-rules', 'ignore-certificate-errors', 'user-data-dir', 'ssl-key-log-file', 'log-net-log', 'js-flags',
  'renderer-cmd-prefix', 'gpu-launcher', 'disable-features', 'enable-features', 'inspect', 'inspect-brk', 'load-extension', 'type',
  'auth-server-whitelist', 'auth-negotiate-delegate-whitelist', 'something-new'];
for (const name of bad) {
  eq([`--${name}`], [`--${name}`]);
  eq([`--${name}=9222`], [`--${name}`]);
  eq([`-${name}=1`], [`-${name}`]);
  eq([`/${name}=1`], [`/${name}`]);
  eq([`--${name.toUpperCase()}`], [`--${name.toUpperCase()}`]);
  eq([`  --${name}`], [`--${name}`]);
  eq(['--updated', 'ferdium://x', `--${name}`], [`--${name}`]);
}
for (const blank of ['\t', '\n', '\u00a0', '\u0085', '\u200b', '\u2003', '\u3000', '\ufeff']) eq([`${blank}--no-sandbox`], ['--no-sandbox']);
// An allowed name does not open the door for anything else
eq(['--updated=1'], ['--updated']);
eq([' --updated'], ['--updated']);
eq(['--updated --no-sandbox'], ['--updated--no-sandbox']);
eq(['---updated'], ['---updated']);
eq(['--'], ['--']);
eq(['-'], ['-']);
eq(['--quit\n--no-sandbox'], ['--quit--no-sandbox']);
eq([`--${'x'.repeat(500)}`], [`--${'x'.repeat(58)}`]);

const total = fine.length + bad.length * 7 + 8 + 8;
console.log(failed === 0 ? `start switches: ${total} checks passed` : `start switches: ${failed} of ${total} checks failed`);
process.exit(failed === 0 ? 0 : 1);
