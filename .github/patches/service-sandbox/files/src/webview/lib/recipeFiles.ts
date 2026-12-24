// Added by ferdium-autobuild (see .github/patches/service-sandbox). Not part of official Ferdium.
//
// Runs inside the sandboxed service page (in Ferdium's isolated world, which the page cannot see).
// Keeps the recipe files that Ferdium's window handed over, under a made-up folder name, and loads
// recipe scripts from them. Recipes get their usual "module", "require" and "__dirname". The only
// module that they can require is "path"; all 441 packaged recipes need nothing else.

import { webFrame } from 'electron';

export const RECIPE_FOLDER = '/recipe';

// The isolated world that Electron uses for contextIsolation
const ISOLATED_WORLD = 999;

let files = new Map<string, string>();
let modules = new Map<string, { exports: any }>();
let slotNumber = 0;

// "/recipe/css/../a.css" -> "/recipe/a.css"; accepts "\" too, as recipes are written on Windows
const normalize = (path: string): string => {
  const parts: string[] = [];
  for (const part of path.replaceAll('\\', '/').split('/')) {
    if (part === '..') {
      parts.pop();
    } else if (part !== '' && part !== '.') {
      parts.push(part);
    }
  }
  return `/${parts.join('/')}`;
};

const joinPaths = (...parts: string[]): string => normalize(parts.join('/'));

const dirname = (path: string): string =>
  normalize(path).split('/').slice(0, -1).join('/') || '/';

const basename = (path: string, suffix = ''): string => {
  const name = normalize(path).split('/').pop() ?? '';
  return suffix !== '' && name !== suffix && name.endsWith(suffix)
    ? name.slice(0, -suffix.length)
    : name;
};

const extname = (path: string): string => {
  const name = basename(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot) : '';
};

const pathModule = {
  basename,
  dirname,
  extname,
  join: joinPaths,
  normalize,
  resolve: joinPaths,
  sep: '/',
};

export const setRecipeFiles = (newFiles: unknown): void => {
  files = new Map();
  modules = new Map();
  if (typeof newFiles === 'object' && newFiles !== null) {
    for (const [name, text] of Object.entries(newFiles)) {
      if (typeof text === 'string') {
        files.set(joinPaths(RECIPE_FOLDER, name), text);
      }
    }
  }
};

export const recipeFileExists = (path: string): boolean =>
  files.has(normalize(path));

export const readRecipeFile = (path: string): string => {
  const text = files.get(normalize(path));
  if (text === undefined) {
    throw new Error(`Recipe file not found: ${path}`);
  }
  return text;
};

export const joinRecipePath = joinPaths;

export const loadRecipeScript = (path: string): any => {
  const file = normalize(path);
  const loaded = modules.get(file);
  if (loaded) {
    return loaded.exports;
  }

  const text = readRecipeFile(file);
  const module = { exports: {} as any };
  modules.set(file, module);
  if (extname(file) === '.json') {
    module.exports = JSON.parse(text);
    return module.exports;
  }

  const folder = dirname(file);
  const requireFromRecipe = (name: string): any => {
    if (name === 'path' || name === 'node:path') {
      return pathModule;
    }
    if (name.startsWith('.') || name.startsWith(`${RECIPE_FOLDER}/`)) {
      const base = name.startsWith('.') ? joinPaths(folder, name) : name;
      const found = [base, `${base}.js`, `${base}.json`, `${base}/index.js`].find(
        candidate => recipeFileExists(candidate),
      );
      if (found) {
        return loadRecipeScript(found);
      }
    }
    throw new Error(
      `"${name}" is not available: services run in a sandbox and can only require "path" and their own files`,
    );
  };

  // executeJavaScriptInIsolatedWorld is not limited by the page's content security policy. The
  // script only stores a function; the function is taken away again before it runs.
  slotNumber += 1;
  const slot = `ferdiumRecipeScript${slotNumber}`;
  webFrame.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [
    {
      code: `globalThis.${slot} = function (module, exports, require, __dirname, __filename) {${text}\n}; undefined;`,
      url: `ferdium-recipe:/${file}`,
    },
  ]);
  const run = (globalThis as any)[slot];
  delete (globalThis as any)[slot];
  if (typeof run !== 'function') {
    modules.delete(file);
    throw new TypeError(`Recipe script has an error: ${file}`);
  }
  run.call(
    module.exports,
    module,
    module.exports,
    requireFromRecipe,
    folder,
    file,
  );
  return module.exports;
};
