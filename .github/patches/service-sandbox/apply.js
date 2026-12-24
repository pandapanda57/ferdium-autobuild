// Runs every Ferdium service in Chromium's sandbox.
//
// Official Ferdium loads a script with full Node.js access into each service page, which switches
// the sandbox off. This patch:
//   1. bundles that script into one file without Node.js modules (esbuild.mjs);
//   2. lets Ferdium's window read the recipe files and hand them over as text;
//   3. moves the right-click menu to the main process and takes @electron/remote away from services;
//   4. lets services send only a few checked messages to the main process;
//   5. forces the sandbox when a service page is attached.
// It also keeps a separate test profile (FERDIUM_APPDATA_DIR) from changing Windows start-up, the
// ferdium: link handler and the taskbar tasks of the normal Ferdium.
//
// Every edit must match the official code exactly once; otherwise the build stops.
// Apply after service-permissions and link-check.
//
// Usage: node apply.js <path to the Ferdium checkout>
'use strict';

const fs = require('fs');
const path = require('path');

// { from, to } replaces one exact text; { start, end, to } replaces from "start" up to "end".
const EDITS = {
  'esbuild.mjs': [
    {
      from: "import * as fs from 'node:fs';\n",
      to: "import * as fs from 'node:fs';\nimport { resolve } from 'node:path';\n",
    },
    {
      from: "  if (isDev) {\n    const serveResult = await esbuild.serve(\n",
      to: `  // Service script for the sandbox: one file, "electron" is the only module it loads
  // (patched by ferdium-autobuild, see .github/patches/service-sandbox)
  await esbuild.build({
    entryPoints: ['src/webview/recipe.ts'],
    outfile: \`\${outDir}/webview/recipe.js\`,
    allowOverwrite: true,
    bundle: true,
    platform: 'browser',
    format: 'cjs',
    // The passkey module is only for Linux and is never loaded on Windows
    external: ['electron', 'electron-webauthn-linux'],
    alias: {
      'node:os': resolve('src/webview/lib/sandboxShims/os.ts'),
      events: resolve('src/webview/lib/sandboxShims/events.js'),
    },
    minify: false,
    minifyWhitespace: true,
    minifyIdentifiers: true,
    keepNames: true,
  });

  if (isDev) {
    const serveResult = await esbuild.serve(
`,
    },
  ],

  'src/webview/recipe.ts': [
    {
      from: "import { existsSync } from 'node:fs';\nimport { join } from 'node:path';\n",
      to: '',
    },
    { from: "import { pathExistsSync, readFileSync } from 'fs-extra';\n", to: '' },
    {
      from: "import RecipeWebview from './lib/RecipeWebview';\n",
      to: "import RecipeWebview from './lib/RecipeWebview';\n" +
        "import {\n  RECIPE_FOLDER,\n  joinRecipePath,\n  loadRecipeScript,\n  readRecipeFile,\n  recipeFileExists,\n  setRecipeFiles,\n} from './lib/recipeFiles';\n",
    },
    { from: "import contextMenu from './contextMenu';\n", to: '' },
    {
      from: "} from './spellchecker';\n",
      to: "} from './spellchecker';\nimport { showTranslatePopup } from './translatePopup';\n",
    },
    {
      start: '    contextMenu(\n',
      end: '    autorun(() => this.update());\n',
      to: `    // The right-click menu runs in the main process; only the translation is shown here
    ipcRenderer.on('service-translate-popup', (_event, text, isError) =>
      showTranslatePopup(String(text), Boolean(isError)),
    );

`,
    },
    {
      from: "  loadRecipeModule(_event, config, recipe) {\n    debug('loadRecipeModule');\n    const modulePath = join(recipe.path, 'webview.js');\n    debug('module path', modulePath);\n",
      to: "  loadRecipeModule(_event, config, recipe, files) {\n    debug('loadRecipeModule');\n    // Sandbox: the files come from Ferdium's window; the folder name is made up\n    setRecipeFiles(files);\n    recipe.path = RECIPE_FOLDER;\n    const modulePath = joinRecipePath(recipe.path, 'webview.js');\n",
    },
    {
      from: '    // Delete module from cache\n    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete\n    delete require.cache[require.resolve(modulePath)];\n',
      to: '',
    },
    {
      from: '      if (existsSync(modulePath)) {\n        require(modulePath)(this.recipe, { ...config, recipe });\n',
      to: '      if (recipeFileExists(modulePath)) {\n        loadRecipeScript(modulePath)(this.recipe, { ...config, recipe });\n',
    },
    {
      from: "    const userCss = join(recipe.path, 'user.css');\n    if (pathExistsSync(userCss)) {\n      const data = readFileSync(userCss);\n",
      to: "    const userCss = joinRecipePath(recipe.path, 'user.css');\n    if (recipeFileExists(userCss)) {\n      const data = readRecipeFile(userCss);\n",
    },
    {
      from: "    const userJs = join(recipe.path, 'user.js');\n    if (pathExistsSync(userJs)) {\n",
      to: "    const userJs = joinRecipePath(recipe.path, 'user.js');\n    if (recipeFileExists(userJs)) {\n",
    },
    {
      from: '        const userJsModule = require(userJs);\n',
      to: '        const userJsModule = loadRecipeScript(userJs);\n',
    },
  ],

  'src/webview/lib/RecipeWebview.ts': [
    { from: "import { BrowserWindow } from '@electron/remote';\n", to: '' },
    {
      from: "import { existsSync, pathExistsSync, readFileSync } from 'fs-extra';\nimport { safeParseInt } from '../../jsUtils';\n",
      to: "import { safeParseInt } from '../../jsUtils';\nimport { readRecipeFile, recipeFileExists } from './recipeFiles';\n",
    },
    {
      from: '  // TODO Remove this once we implement a proper wrapper.\n  get BrowserWindow() {\n    return BrowserWindow;\n  }\n\n',
      to: '',
    },
    { from: '      if (pathExistsSync(file)) {\n', to: '      if (recipeFileExists(file)) {\n' },
    {
      from: "        styles.textContent = readFileSync(file, 'utf8');\n",
      to: '        styles.textContent = readRecipeFile(file);\n',
    },
    {
      from: "        if (existsSync(file)) {\n          return readFileSync(file, 'utf8');\n        }\n",
      to: '        if (recipeFileExists(file)) {\n          return readRecipeFile(file);\n        }\n',
    },
  ],

  'src/webview/darkmode.ts': [
    {
      from: "import { join } from 'node:path';\nimport { pathExistsSync, readFileSync } from 'fs-extra';\n",
      to: "import {\n  joinRecipePath,\n  readRecipeFile,\n  recipeFileExists,\n} from './lib/recipeFiles';\n",
    },
    { from: "  return join(recipePath, 'darkmode.css');\n", to: "  return joinRecipePath(recipePath, 'darkmode.css');\n" },
    {
      from: '  return pathExistsSync(darkModeFilePath(recipePath));\n',
      to: '  return recipeFileExists(darkModeFilePath(recipePath));\n',
    },
    { from: '    const data = readFileSync(darkmodeCss);\n', to: '    const data = readRecipeFile(darkmodeCss);\n' },
  ],

  'src/webview/contextMenuBuilder.ts': [
    {
      from: "import { Menu, MenuItem } from '@electron/remote';\nimport { type WebContents, ipcRenderer } from 'electron';\n",
      to: "// Runs in the main process (patched by ferdium-autobuild, see .github/patches/service-sandbox)\nimport {\n  Menu,\n  MenuItem,\n  Notification,\n  type WebContents,\n  clipboard,\n} from 'electron';\n",
    },
    {
      from: "import {\n  writeImageDataUrlToClipboard,\n  writeTextToClipboard,\n} from '../helpers/clipboard-helpers';\n",
      to: "import { translateTo } from '../helpers/translation-helpers';\n",
    },
    {
      start: '// Get translated text via IPC - currently unused but kept for future use\n',
      end: 'const matchesWord = (string: string) => {\n',
      to: `let translations: { [key: string]: string } = {};

export const setContextMenuTranslations = (newTranslations: {
  [key: string]: string;
}): void => {
  translations = newTranslations;
};

const getTranslatedTextSync = (key: string, fallback: string): string =>
  translations[key] || fallback;

const writeTextToClipboard = async (text: string): Promise<void> => {
  await clipboard.writeText(text);
};

// Only web addresses: the main process may open more types of address than a page may
const openInService = (webContents: WebContents, url: string): void => {
  if (/^https?:/i.test(url)) {
    webContents.loadURL(url).catch(() => {
      // The service shows its own error page
    });
  }
};

`,
    },
    {
      start: 'const childOf = (node, ancestor) => {\n',
      end: 'interface ContextMenuStringTable {\n',
      to: '',
    },
    {
      from: '    const video = document.querySelectorAll(\'video\')[0];\n\n    if (\n      document.pictureInPictureEnabled &&\n      !video.disablePictureInPicture &&\n      this.isSrcUrlValid(menuInfo)\n    ) {\n',
      to: '    const webContents = this.getWebContents();\n\n    if (\n      menuInfo.mediaFlags.canShowPictureInPicture &&\n      this.isSrcUrlValid(menuInfo)\n    ) {\n',
    },
    {
      from: '          checked: !!document.pictureInPictureElement,\n          click: async () => {\n            await (document.pictureInPictureElement\n              ? document.exitPictureInPicture()\n              : video.requestPictureInPicture());\n          },\n',
      to: `          checked: menuInfo.mediaFlags.isShowingPictureInPicture,
          click: async () => {
            // Runs in Ferdium's isolated world of the page, as a user action
            await webContents.executeJavaScriptInIsolatedWorld(
              999,
              [
                {
                  code: \`(document.pictureInPictureElement
                    ? document.exitPictureInPicture()
                    : document.querySelector('video')?.requestPictureInPicture()
                  )?.catch(console.error); undefined;\`,
                },
              ],
              true,
            );
          },
`,
    },
    {
      from: '    const generateTranslationItems = async (\n',
      to: `    const translatePopup = (text: string, isError: boolean = false) => {
      this.getWebContents().send('service-translate-popup', text, isError);
    };

    const generateTranslationItems = async (
`,
    },
    {
      from: "      const translatedText = await ipcRenderer.invoke('translate', {\n        text: menuInfo.selectionText,\n        translateToLanguage,\n        translatorEngine,\n      });\n",
      to: '      const translatedText = await translateTo(\n        menuInfo.selectionText,\n        translateToLanguage,\n        translatorEngine,\n      );\n',
    },
    {
      from: '        const result = this.convertImageToBase64(\n          menuInfo.srcURL,\n          (dataURL: string) => {\n            writeImageDataUrlToClipboard(dataURL).catch(console.error);\n          },\n        );\n',
      to: '        this.getWebContents().copyImageAt(menuInfo.x, menuInfo.y);\n',
    },
    {
      from: "              `Image copied from URL: ${menuInfo.srcURL}`,\n            ).replace('{url}', menuInfo.srcURL),\n        );\n        return result;\n",
      to: "              `Image copied from URL: ${menuInfo.srcURL}`,\n            ).replace('{url}', menuInfo.srcURL),\n        );\n",
    },
    {
      from: '        const result = writeTextToClipboard(menuInfo.srcURL);\n',
      to: '        writeTextToClipboard(menuInfo.srcURL).catch(console.error);\n',
    },
    {
      from: "              `Image URL copied: ${menuInfo.srcURL}`,\n            ).replace('{url}', menuInfo.srcURL),\n        );\n        return result;\n",
      to: "              `Image URL copied: ${menuInfo.srcURL}`,\n            ).replace('{url}', menuInfo.srcURL),\n        );\n",
    },
    {
      start: "      const clickHandler = menuInfo.srcURL.startsWith('blob:')\n",
      end: '      const downloadImage = new MenuItem({\n',
      to: `      const clickHandler = () => {
        this.getWebContents().downloadURL(menuInfo.srcURL);
        this._sendNotificationOnClipboardEvent(
          menuInfo.clipboardNotifications,
          () =>
            getTranslatedTextSync(
              'contextMenu.imageDownloaded',
              \`Image downloaded: \${menuInfo.srcURL}\`,
            ).replace('{url}', menuInfo.srcURL),
        );
      };
`,
    },
    {
      start: '  /**\n   * Converts an image to a base-64 encoded string.\n',
      end: "  /**\n   * Adds the 'go back' menu item\n",
      to: '',
    },
    {
      from: "          writeTextToClipboard(window.location.href).catch(console.error);\n",
      to: '          const { pageURL } = menuInfo;\n          writeTextToClipboard(pageURL).catch(console.error);\n',
    },
    {
      from: "                `Page URL copied: ${window.location.href}`,\n              ).replace('{url}', window.location.href),\n",
      to: "                `Page URL copied: ${pageURL}`,\n              ).replace('{url}', pageURL),\n",
    },
    {
      from: '    const baseURL = new window.URL(menuInfo.pageURL);\n',
      to: '    const baseURL = new URL(menuInfo.pageURL);\n',
    },
    {
      from: '          // webContents.loadURL(baseURL.origin);\n          window.location.href = baseURL.origin;\n',
      to: '          openInService(this.getWebContents(), baseURL.origin);\n',
    },
    {
      from: '          window.location.href = menuInfo.linkURL;\n',
      to: '          // Without a link this reloads the page, as before\n          openInService(\n            this.getWebContents(),\n            menuInfo.linkURL || menuInfo.pageURL,\n          );\n',
    },
    {
      start: '    // eslint-disable-next-line no-new\n    new window.Notification(\n',
      end: '  }\n}\n',
      to: `    new Notification({
      title: getTranslatedTextSync(
        'contextMenu.dataCopiedToClipboard',
        'Data copied into Clipboard',
      ),
      body: notificationText(),
    }).show();
`,
    },
  ],

  'src/index.ts': [
    {
      from: "import { EventEmitter } from 'node:events';\n",
      to: "// First import: checks who sends a message, for every listener registered after it\n// (patched by ferdium-autobuild, see .github/patches/service-sandbox)\nimport './electron/serviceMessageGuard';\n\nimport { EventEmitter } from 'node:events';\n",
    },
    {
      from: "} from './electron/permissionGuard';\n",
      to: "} from './electron/permissionGuard';\nimport { attachServiceContextMenu } from './electron/serviceContextMenu';\n",
    },
    {
      from: `  app.on('browser-window-created', (_, window) => {
    enableWebContents(window.webContents);
  });
`,
      to: `  app.on('browser-window-created', (_, window) => {
    // Never for pop-ups of services
    if (window.webContents.session === session.defaultSession) {
      enableWebContents(window.webContents);
    }
  });

  // Every embedded page runs in the sandbox, whatever the <webview> tag asks for
  // (patched by ferdium-autobuild, see .github/patches/service-sandbox)
  const servicePreloads = [
    join(__dirname, 'webview', 'recipe.js'),
    join(__dirname, 'features', 'todos', 'preload.js'),
  ];
  mainWindow.webContents.on('will-attach-webview', (_e, webPreferences) => {
    webPreferences.sandbox = true;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.nodeIntegrationInWorker = false;
    webPreferences.contextIsolation = true;
    if (
      webPreferences.preload &&
      !servicePreloads.includes(normalize(webPreferences.preload))
    ) {
      debug('Unknown preload script was removed:', webPreferences.preload);
      delete webPreferences.preload;
    }
  });
`,
    },
    {
      from: "import { basename, join } from 'node:path';\n",
      to: "import { basename, join, normalize } from 'node:path';\n",
    },
    {
      from: '      enableWebContents(contents);\n',
      to: `      attachServiceContextMenu(contents, {
        getSetting: key => settings.get(key),
        getTranslations: locale => generatedTranslations()[locale],
      });
`,
    },
    {
      from: "      contents.on('did-create-window', child => {\n        enableWebContents(child.webContents);\n",
      to: "      contents.on('did-create-window', child => {\n",
    },
    {
      from: '  enableWebContents(child.webContents);\n  child.webContents.setWebRTCIPHandlingPolicy(webRTCIPHandlingPolicy);\n  child.show();\n',
      to: '  child.webContents.setWebRTCIPHandlingPolicy(webRTCIPHandlingPolicy);\n  child.show();\n',
    },
    {
      from: '  if (!app.isDefaultProtocolClient(protocolClient, process.execPath)) {\n',
      to: '  // A separate test profile must not take over links and taskbar tasks of the normal Ferdium\n  const isTestProfile = process.env.FERDIUM_APPDATA_DIR != null;\n  if (\n    !isTestProfile &&\n    !app.isDefaultProtocolClient(protocolClient, process.execPath)\n  ) {\n',
    },
    {
      from: '  if (isWindows) {\n    const extraArgs = isDevMode ? `${__dirname} ` : \'\';\n',
      to: '  if (isWindows && !isTestProfile) {\n    const extraArgs = isDevMode ? `${__dirname} ` : \'\';\n',
    },
  ],

  'src/stores/AppStore.ts': [
    {
      from: '    if (this.stores.settings.all.stats.appStarts === 1) {\n',
      to: '    // A separate test profile must not change Windows start-up (patched by ferdium-autobuild)\n    if (\n      this.stores.settings.all.stats.appStarts === 1 &&\n      process.env.FERDIUM_APPDATA_DIR == null\n    ) {\n',
    },
  ],

  'src/components/services/content/ServiceWebview.tsx': [
    { from: '        nodeintegration\n', to: '' },
    { from: '        }, contextIsolation=1`}\n', to: '        }, contextIsolation=1, sandbox=1`}\n' },
  ],

  'src/stores/ServicesStore.ts': [
    {
      from: "import { isInTimeframe } from '../helpers/schedule-helpers';\n",
      to: "import { isInTimeframe } from '../helpers/schedule-helpers';\nimport { readServiceFiles } from '../helpers/service-files-helpers';\n",
    },
    {
      from: "const debug = require('../preload-safe-debug')('Ferdium:ServiceStore');\n",
      to: `const debug = require('../preload-safe-debug')('Ferdium:ServiceStore');

// An icon address from a service: a file or network-share address would make Windows sign in to
// another computer (patched by ferdium-autobuild, see .github/patches/service-sandbox)
const isSafeIconUrl = (url: unknown): boolean =>
  typeof url === 'string' && /^(https?:|data:image\\/)/i.test(url);
`,
    },
    {
      from: '            options.icon = options.icon || service.icon;\n',
      to: '            options.icon = isSafeIconUrl(options.icon)\n              ? options.icon\n              : service.icon;\n',
    },
    {
      from: '        if (service.iconUrl !== url && !service.hasCustomUploadedIcon) {\n',
      to: '        if (\n          isSafeIconUrl(url) &&\n          service.iconUrl !== url &&\n          !service.hasCustomUploadedIcon\n        ) {\n',
    },
    {
      from: '          franzVersion: ferdiumVersion,\n        },\n        service.recipe,\n      );\n',
      to: "          franzVersion: ferdiumVersion,\n        },\n        // Sandbox: the page gets the files as text, and not the folder name on this computer\n        { ...service.recipe, path: '' },\n        readServiceFiles(service.recipe.path),\n      );\n",
    },
  ],
};

const REMOVED = ['src/webview/contextMenu.ts'];

const count = (text, part) => text.split(part).length - 1;

function edit(file, src, edits) {
  for (const { from, start, end, to } of edits) {
    if (from !== undefined) {
      if (count(src, from) !== 1) {
        throw new Error(`${file}: expected this code exactly once, found ${count(src, from)}:\n${from}`);
      }
      src = src.replace(from, () => to);
    } else {
      const a = src.indexOf(start);
      const b = a < 0 ? -1 : src.indexOf(end, a + start.length);
      if (count(src, start) !== 1 || b < 0) {
        throw new Error(`${file}: block not found exactly once:\n${start}...\n${end}`);
      }
      src = src.slice(0, a) + to + src.slice(b);
    }
  }
  return src;
}

// Code that must not be left in a file that runs inside a service page
const FORBIDDEN = {
  'src/webview/recipe.ts': /fs-extra|node:fs|node:path|@electron\/remote|require\((?!'electron-webauthn-linux'|'\.\.\/preload-safe-debug')/,
  'src/webview/darkmode.ts': /fs-extra|node:|@electron\/remote/,
  'src/webview/lib/RecipeWebview.ts': /fs-extra|node:|@electron\/remote/,
  'src/webview/contextMenuBuilder.ts': /@electron\/remote|ipcRenderer|\bdocument\.(?!pictureInPicture|exitPicture|querySelector\('video'\))|window\.|localStorage/,
};

function apply(root) {
  const results = {};
  for (const [file, edits] of Object.entries(EDITS)) {
    const raw = fs.readFileSync(path.join(root, file), 'utf8');
    const text = edit(file, raw.replace(/\r\n/g, '\n'), edits);
    if (FORBIDDEN[file]?.test(text)) {
      throw new Error(`${file}: still contains "${text.match(FORBIDDEN[file])[0]}"`);
    }
    results[file] = raw.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text;
  }
  const index = results['src/index.ts'];
  if (count(index, 'enableWebContents(') !== 2) {
    throw new Error('src/index.ts: only the two calls for Ferdium\'s own windows may use enableWebContents');
  }

  const added = path.join(__dirname, 'files');
  for (const name of fs.readdirSync(added, { recursive: true })) {
    if (fs.statSync(path.join(added, name)).isDirectory()) continue;
    const target = path.join(root, name);
    if (fs.existsSync(target)) throw new Error(`${name} already exists in Ferdium`);
    results[name] = fs.readFileSync(path.join(added, name), 'utf8');
  }

  // Nothing is written before every edit has matched
  for (const [name, text] of Object.entries(results)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  for (const name of REMOVED) fs.rmSync(path.join(root, name));
  console.log(`Services run in the sandbox: ${Object.keys(EDITS).length} files changed, ${Object.keys(results).length - Object.keys(EDITS).length} added, ${REMOVED.length} removed`);
}

if (require.main === module) {
  if (!process.argv[2]) {
    console.error('usage: node apply.js <ferdium checkout>');
    process.exit(2);
  }
  try {
    apply(process.argv[2]);
  } catch (error) {
    console.error(`service-sandbox: ${error.message}\nUpstream changed this code: review the patch before building.`);
    process.exit(1);
  }
}
