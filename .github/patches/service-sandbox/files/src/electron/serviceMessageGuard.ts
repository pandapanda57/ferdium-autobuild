// Added by ferdium-autobuild (see .github/patches/service-sandbox). Not part of official Ferdium.
//
// Ferdium's main process listens to about 30 kinds of messages and does not look at who sends
// them. That is a problem once a service page is sandboxed: a page that breaks out of its own code
// can still send messages, for example to change settings or to switch off certificate checks.
//
// This file must be the first import of src/index.ts. It wraps ipcMain, so every listener that is
// registered later (also the ones of @electron/remote) only gets:
//   - every message from Ferdium's own windows (default session, not a <webview>);
//   - from services and their pop-ups: the few messages below, with checked contents, and only
//     about the service itself.
// Everything else is refused.

import { basename } from 'node:path';
import { type WebContents, ipcMain, session } from 'electron';

const debug = require('../preload-safe-debug')('Ferdium:ServiceMessageGuard');

type Rule = (args: any[], sender: WebContents) => any[] | null;

const isObject = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isOwnService = (serviceId: unknown, sender: WebContents): boolean =>
  typeof serviceId === 'string' &&
  serviceId !== '' &&
  basename(sender.session.storagePath || '') === `service-${serviceId}`;

// Returns the arguments to pass on, or null to refuse the message.
const SERVICE_RULES = new Map<string, Rule>([
  [
    'find-in-page',
    ([text, options]) =>
      typeof text === 'string' && text !== ''
        ? [text.slice(0, 1000), isObject(options) ? options : {}]
        : null,
  ],
  [
    'stop-find-in-page',
    ([action]) => (typeof action === 'string' ? [action] : null),
  ],
  [
    'detect-language',
    ([data]) =>
      typeof data?.sample === 'string'
        ? [{ sample: data.sample.slice(0, 2000) }]
        : null,
  ],
  [
    'set-spellchecker-locales',
    ([data], sender) =>
      typeof data?.locale === 'string' && isOwnService(data.serviceId, sender)
        ? [{ locale: data.locale, serviceId: data.serviceId }]
        : null,
  ],
]);

// Passkey support, only set up on Linux
if (process.platform === 'linux') {
  for (const name of ['create', 'get', 'hasCredentials']) {
    SERVICE_RULES.set(`webauthn:${name}`, args => args);
  }
}

const isFerdiumWindow = (sender: WebContents): boolean =>
  sender.getType() !== 'webview' && sender.session === session.defaultSession;

const checkMessage = (
  channel: string,
  sender: WebContents,
  args: any[],
): any[] | null => {
  if (isFerdiumWindow(sender)) {
    return args;
  }
  const rule = SERVICE_RULES.get(channel);
  const checked = rule ? rule(args, sender) : null;
  if (checked === null) {
    debug('Refused a message from a service:', channel);
  }
  return checked;
};

const main = ipcMain as any;

for (const method of ['on', 'addListener', 'once', 'prependListener']) {
  const original = main[method];
  if (typeof original !== 'function') continue;
  main[method] = function guardedListen(channel: string, listener: any) {
    const guarded = (event: any, ...args: any[]) => {
      const checked = checkMessage(channel, event.sender, args);
      if (checked === null) {
        // Ends a synchronous message, so the page does not wait forever
        event.returnValue = null;
        return undefined;
      }
      return listener(event, ...checked);
    };
    // Lets removeListener() find the wrapper by the original function
    guarded.listener = listener.listener ?? listener;
    return original.call(this, channel, guarded);
  };
}

for (const method of ['handle', 'handleOnce']) {
  const original = main[method];
  main[method] = function guardedHandle(channel: string, listener: any) {
    return original.call(this, channel, (event: any, ...args: any[]) => {
      const checked = checkMessage(channel, event.sender, args);
      if (checked === null) {
        throw new Error(`Services may not use "${channel}"`);
      }
      return listener(event, ...checked);
    });
  };
}
