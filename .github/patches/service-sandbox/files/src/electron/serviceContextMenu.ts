// Added by ferdium-autobuild (see .github/patches/service-sandbox). Not part of official Ferdium.
//
// Shows the right-click menu of a service from the main process. Official Ferdium builds the menu
// inside the service page, which needs full control of the main process (@electron/remote).

import type { WebContents } from 'electron';
import { DEFAULT_APP_SETTINGS } from '../config';
import {
  ContextMenuBuilder,
  setContextMenuTranslations,
} from '../webview/contextMenuBuilder';

export interface ServiceContextMenuOptions {
  getSetting: (key: string) => any;
  getTranslations: (locale: string) => { [key: string]: string } | undefined;
}

const MENU_SETTINGS = [
  'searchEngine',
  'clipboardNotifications',
  'enableTranslator',
  'translatorEngine',
  'translatorLanguage',
];

let currentLocale = '';

export const attachServiceContextMenu = (
  contents: WebContents,
  { getSetting, getTranslations }: ServiceContextMenuOptions,
): void => {
  const builder = new ContextMenuBuilder(contents);

  contents.on('context-menu', (_event, params) => {
    const locale = getSetting('locale') || 'en-US';
    if (locale !== currentLocale) {
      currentLocale = locale;
      setContextMenuTranslations(getTranslations(locale) || {});
    }

    const menuSettings = Object.fromEntries(
      MENU_SETTINGS.map(key => [
        key,
        getSetting(key) ?? DEFAULT_APP_SETTINGS[key],
      ]),
    );
    builder
      .showPopupMenu({ ...params, ...menuSettings } as any)
      .catch(console.error);
  });
};
