// Reads Electron's safety switches ("fuses") from a finished Ferdium.exe and fails unless every one
// is in the expected position. Order and names: Electron docs, tutorial/fuses.
//
// Usage: node fuses.js <path to Ferdium.exe>
'use strict';

const fs = require('fs');

const SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
const EXPECTED = [
  ['RunAsNode', false],
  ['EnableCookieEncryption', true],
  ['EnableNodeOptionsEnvironmentVariable', false],
  ['EnableNodeCliInspectArguments', false],
  ['EnableEmbeddedAsarIntegrityValidation', true],
  ['OnlyLoadAppFromAsar', true],
];

try {
  const exe = fs.readFileSync(process.argv[2]);
  const at = exe.indexOf(SENTINEL);
  if (at < 0 || exe.indexOf(SENTINEL, at + 1) >= 0) throw new Error('fuse marker not found exactly once');
  const start = at + SENTINEL.length;
  if (exe[start] !== 1) throw new Error(`unknown fuse version ${exe[start]}`);
  let wrong = exe[start + 1] < EXPECTED.length ? 1 : 0;
  EXPECTED.forEach(([name, want], i) => {
    const byte = String.fromCharCode(exe[start + 2 + i]);
    const ok = byte === (want ? '1' : '0');
    if (!ok) wrong++;
    console.log(`${ok ? 'ok   ' : 'WRONG'} ${name}: ${{ 0: 'off', 1: 'on' }[byte] ?? `unknown (${byte})`}, wanted ${want ? 'on' : 'off'}`);
  });
  if (wrong > 0) throw new Error(`${wrong} fuse problem(s)`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
