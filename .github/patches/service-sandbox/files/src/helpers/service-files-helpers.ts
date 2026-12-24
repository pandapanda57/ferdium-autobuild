// Added by ferdium-autobuild (see .github/patches/service-sandbox). Not part of official Ferdium.
//
// A sandboxed service page cannot read files. Ferdium's own window reads the script, style and data
// files of the service's recipe and hands them over as text. The page never sends a file name, so
// it cannot ask for anything else.

import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';

const debug = require('../preload-safe-debug')('Ferdium:ServiceFiles');

const EXTENSIONS = new Set(['.js', '.css', '.json']);
const SKIPPED_FOLDERS = new Set(['node_modules', '.git']);
const MAX_DEPTH = 4;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;

export const readServiceFiles = (
  recipePath: string,
): { [name: string]: string } => {
  const files: { [name: string]: string } = {};
  let total = 0;

  const readFolder = (folder: string, prefix: string, depth: number) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      // lstat: a link is neither a file nor a folder here, so links are never followed
      const info = lstatSync(path);
      if (info.isDirectory()) {
        if (depth < MAX_DEPTH && !SKIPPED_FOLDERS.has(name)) {
          readFolder(path, `${prefix}${name}/`, depth + 1);
        }
      } else if (info.isFile() && EXTENSIONS.has(extname(name).toLowerCase())) {
        if (
          info.size > MAX_FILE_BYTES ||
          total + info.size > MAX_TOTAL_BYTES
        ) {
          console.warn('Service file is too large and was left out:', path);
        } else {
          total += info.size;
          files[`${prefix}${name}`] = readFileSync(path, 'utf8');
        }
      }
    }
  };

  try {
    readFolder(recipePath, '', 0);
  } catch (error) {
    console.error('Could not read the files of a service:', error);
  }
  debug('Service files for', recipePath, Object.keys(files));
  return files;
};
