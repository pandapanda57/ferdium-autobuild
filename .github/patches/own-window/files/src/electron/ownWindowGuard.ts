// Added by ferdium-autobuild (see .github/patches/own-window). Not part of official Ferdium.
//
// Ferdium's own windows run without Chromium's sandbox and have full access to files. So they may
// only ever show the page that Ferdium opened in them: no outside page, and no other local file.
// Services are not affected; they run in <webview> tags with a session of their own.

import { app, session } from 'electron';

const debug = require('../preload-safe-debug')('Ferdium:OwnWindowGuard');

const withoutHash = (url: string): string => url.split('#')[0];

let locked = false;

/** Call once the app is ready, before the first window is created. */
export const lockOwnWindows = (): void => {
  if (locked) return;
  locked = true;

  app.on('web-contents-created', (_event, contents) => {
    if (
      contents.getType() === 'webview' ||
      contents.session !== session.defaultSession
    ) {
      return;
    }
    const keepPage = (event: { url: string; preventDefault: () => void }) => {
      // Reloading the same page is fine
      if (withoutHash(event.url) !== withoutHash(contents.getURL())) {
        event.preventDefault();
        debug('Refused to leave the page of an own window for:', event.url);
      }
    };
    contents.on('will-frame-navigate', keepPage);
    contents.on('will-navigate', keepPage);
    contents.on('will-redirect', keepPage);
  });

  // Second barrier: no outside page in any window of the default session, whoever opens it.
  // Data that Ferdium itself loads (icons, its server) is not a page and is not affected.
  session.defaultSession.webRequest.onBeforeRequest(
    {
      urls: ['http://*/*', 'https://*/*', 'ftp://*/*'],
      types: ['mainFrame', 'subFrame'],
    },
    (details, callback) => {
      debug('Refused an outside page in an own window:', details.url);
      callback({ cancel: true });
    },
  );
};
