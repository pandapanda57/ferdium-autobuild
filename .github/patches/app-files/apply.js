// Leaves the install tools of sqlite3 out of the finished Ferdium (leave-out.txt). The build itself
// still has them. check.js confirms the result in the finished program.
//
// Usage: node apply.js <path to electron-builder.yml>
'use strict';

const fs = require('fs');
const path = require('path');

try {
  const file = process.argv[2];
  if (!file) throw new Error('usage: node apply.js <electron-builder.yml>');
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (/^(files|disableDefaultIgnoredFiles|onNodeModuleFile):/m.test(text)) throw new Error('electron-builder.yml has its own file list now: review this patch');
  const folders = fs
    .readFileSync(path.join(__dirname, 'leave-out.txt'), 'utf8')
    .split(/\r?\n/)
    .filter(line => line && !line.startsWith('#'));
  for (const name of folders) if (!/^node_modules(\/@?[\w.-]+)+$/.test(name)) throw new Error(`not a package folder: ${name}`);
  // Only exclusions: electron-builder then still starts from "everything"
  const list = folders.map(name => `  - '!${name}/**'\n`).join('');
  fs.writeFileSync(file, `${text.trimEnd()}\n\nfiles:\n${list}`);
  console.log(`${folders.length} package folders of install tools stay out of the app`);
} catch (error) {
  console.error(`app-files: ${error.message}`);
  process.exit(1);
}
