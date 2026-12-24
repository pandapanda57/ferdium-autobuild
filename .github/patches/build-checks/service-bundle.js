// Checks the bundled service script: a sandboxed page can load only "electron". Fails if the bundle
// asks for anything else, or if official Ferdium's old, unbundled script was packaged.
//
// Usage: node service-bundle.js <build folder>/webview/recipe.js
'use strict';

const fs = require('fs');

// The passkey module is named behind a check for Linux and never loaded on Windows
const ALLOWED = new Set(['electron', 'electron-webauthn-linux']);

try {
  const code = fs.readFileSync(process.argv[2], 'utf8');
  const names = [...new Set([...code.matchAll(/\brequire\(\s*["'`]([^"'`]+)["'`]\s*\)/g)].map(m => m[1]))];
  // "util" is named by lodash inside a try block; without it lodash uses its own functions
  const others = names.filter(name => !ALLOWED.has(name) && name !== 'util');
  console.log(`service script: ${(code.length / 1024).toFixed(0)} KB, loads: ${names.join(', ')}`);
  if (!names.includes('electron')) throw new Error('"electron" is missing: this is not the service script');
  if (others.length > 0) throw new Error(`not possible in the sandbox: ${others.join(', ')}`);
  if (code.length < 100_000) throw new Error('too small: the service script was not bundled');
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
