// Test for the right-click link check. Runs Ferdium's REAL url-helpers.ts together with the REAL
// patched calls from contextMenuBuilder.ts and records what would be handed to Windows.
//
// Usage: node test.js <patched ferdium checkout> [<original contextMenuBuilder.ts>]
'use strict';

const fs = require('fs');
const path = require('path');
const { stripTypeScriptTypes } = require('module');

const root = process.argv[2];
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

const protocols = read(path.join(root, 'src/config.ts')).match(/export const ALLOWED_PROTOCOLS = (\[[^\]]*\]);/);
if (!protocols) throw new Error('ALLOWED_PROTOCOLS not found in src/config.ts');

const helpers = stripTypeScriptTypes(read(path.join(root, 'src/helpers/url-helpers.ts')))
  .replace(/^import .*$/gm, '')
  .replace(/^const debug = .*$/m, 'const debug = () => {};')
  .replace(/^export /gm, '');
const opened = [];
const openExternalUrl = new Function(
  'shell', 'ALLOWED_PROTOCOLS', 'URL',
  `${helpers}\nreturn openExternalUrl;`,
)({ openExternal: url => opened.push(url) }, JSON.parse(protocols[1].replace(/'/g, '"')), URL);

const clickCode = (file, field) => {
  const calls = read(file).split('\n').filter(line => line.includes(`openExternalUrl(menuInfo.${field}`));
  if (calls.length !== 1) throw new Error(`expected one call with ${field} in ${file}, found ${calls.length}`);
  return new Function('openExternalUrl', 'menuInfo', calls[0]);
};
const click = (file, field, url) => {
  opened.length = 0;
  clickCode(file, field)(openExternalUrl, { [field]: url });
  return opened.length > 0;
};

const patched = path.join(root, 'src/webview/contextMenuBuilder.ts');
const cases = [
  // address, link opens, page opens
  ['https://example.com/a?b=c', true, true],
  ['http://example.com/', true, true],
  ['ftp://example.com/x', true, true],
  ['ferdium://service', true, true],
  ['mailto:someone@example.com', true, false],
  ['MAILTO:someone@example.com', true, false],
  ['file:///C:/Windows/System32/calc.exe', false, false],
  ['file://server/share/x.exe', false, false],
  ['ms-msdt:/id PCWDiagnostic', false, false],
  ['search-ms:query=x&crumb=location:\\\\server\\share', false, false],
  ['ms-officecmd:{}', false, false],
  ['vscode://x', false, false],
  ['javascript:alert(1)', false, false],
  ['data:text/html,x', false, false],
  ['about:blank', false, false],
  ['x-mailto:someone@example.com', false, false],
  ['', false, false],
];

let failed = 0;
const eq = (name, got, want) => {
  if (got !== want) {
    failed++;
    console.error(`FAILED ${name}: got ${got}, wanted ${want}`);
  }
};
for (const [url, link, page] of cases) {
  eq(`link ${url}`, click(patched, 'linkURL', url), link);
  eq(`page ${url}`, click(patched, 'pageURL', url), page);
}
if (process.argv[3]) {
  // Shows that the upstream code opens such links, so this patch is still needed.
  eq('original code opens a file link', click(process.argv[3], 'linkURL', 'file:///C:/Windows/System32/calc.exe'), true);
}
console.log(`${cases.length * 2} link checks, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
