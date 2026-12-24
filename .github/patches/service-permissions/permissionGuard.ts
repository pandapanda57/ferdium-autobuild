// Added by ferdium-autobuild (see .github/patches/service-permissions). Not part of official Ferdium.
//
// Official Ferdium grants every service the camera, the microphone, clipboard contents and screen
// capture without a question. This guard asks first:
//   - camera, microphone, clipboard contents: once per site in each service; "Allow" and "Block"
//     are remembered;
//   - screen: every time, because a remembered "Allow" would let a service capture the screen
//     later without anybody seeing it; only "Block" is remembered;
//   - "Not now", Esc or closing the question: blocked until Ferdium restarts, so a site cannot
//     repeat the question;
//   - while Password Lock is on: refused without a question and without remembering anything.
//
// Electron 45 (shell/browser/web_contents_permission_helper.cc): camera, microphone and screen
// streams always go through the permission REQUEST handler. The permission CHECK handler only
// answers status queries and device lists, and Electron has no "prompt" status, only granted or
// denied. An undecided status query therefore says "granted", so that sites go on to make the
// request that shows the question. Everything else that is undecided says "denied".
//
// This file has no Electron imports, so the test can run it on its own.

export type PermissionKind = 'camera' | 'microphone' | 'clipboard' | 'screen';
export type PermissionAnswer = 'allow' | 'block' | 'later';
type Decision = 'allow' | 'block';

export interface PermissionGuardOptions {
  load: () => unknown;
  save: (decisions: Record<string, Decision>) => void;
  ask: (site: string, kinds: PermissionKind[]) => Promise<PermissionAnswer>;
  isLocked: () => boolean;
}

export interface PermissionRequestInfo {
  service: string;
  permission: string;
  details: any;
  isAlive: () => boolean;
}

export interface PermissionCheckInfo {
  service: string;
  permission: string;
  requestingOrigin: string;
  details: any;
}

const GUARDED = new Set(['media', 'display-capture', 'clipboard-read']);

export const isGuardedPermission = (permission: string): boolean =>
  GUARDED.has(permission);

const siteOf = (url: unknown): string | null => {
  if (typeof url !== 'string') {
    return null;
  }
  try {
    const { protocol, origin } = new URL(url);
    return protocol === 'https:' || protocol === 'http:' ? origin : null;
  } catch {
    return null;
  }
};

const kindsOf = (permission: string, mediaTypes: unknown): PermissionKind[] => {
  if (permission === 'display-capture') {
    return ['screen'];
  }
  if (permission === 'clipboard-read') {
    return ['clipboard'];
  }
  const types = Array.isArray(mediaTypes) ? mediaTypes : [];
  const kinds: PermissionKind[] = [];
  if (types.includes('video')) {
    kinds.push('camera');
  }
  if (types.includes('audio')) {
    kinds.push('microphone');
  }
  // Type not given: ask for both, never for less than the page may get.
  return kinds.length > 0 ? kinds : ['camera', 'microphone'];
};

export const permissionQuestion = (
  site: string,
  kinds: PermissionKind[],
): { message: string; detail: string } => {
  if (kinds.includes('screen')) {
    return {
      message: `Allow ${site} to capture your screen?`,
      detail:
        'Ferdium asks this every time. "Block" is remembered. "Not now" blocks it until Ferdium restarts.',
    };
  }
  const names = kinds.map(kind =>
    kind === 'clipboard' ? 'the contents of your clipboard' : `your ${kind}`,
  );
  const verb = kinds.includes('clipboard') ? 'read' : 'use';
  return {
    message: `Allow ${site} to ${verb} ${names.join(' and ')}?`,
    detail:
      'Ferdium remembers "Allow" and "Block" for this site in this service. "Not now" blocks it until Ferdium restarts.',
  };
};

export const createPermissionGuard = (options: PermissionGuardOptions) => {
  const decisions = new Map<string, Decision>();
  const notNow = new Set<string>();
  let queue: Promise<unknown> = Promise.resolve();

  try {
    const stored = options.load();
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      for (const [key, value] of Object.entries(stored)) {
        // A saved "allow" for the screen is never valid.
        if (value === 'block' || (value === 'allow' && !key.endsWith('|screen'))) {
          decisions.set(key, value);
        }
      }
    }
  } catch {
    // Unreadable file: ask again.
  }

  const keyOf = (service: string, site: string, kind: PermissionKind) =>
    `${service}|${site}|${kind}`;

  const statusOf = (key: string): Decision | undefined =>
    notNow.has(key) ? 'block' : decisions.get(key);

  // true = allowed, false = blocked, undefined = not decided yet
  const statusOfAll = (
    service: string,
    site: string,
    kinds: PermissionKind[],
  ): boolean | undefined => {
    const all = kinds.map(kind => statusOf(keyOf(service, site, kind)));
    if (all.includes('block')) {
      return false;
    }
    return all.every(status => status === 'allow') ? true : undefined;
  };

  const askNow = async (
    { service, isAlive }: PermissionRequestInfo,
    site: string,
    kinds: PermissionKind[],
  ): Promise<boolean> => {
    // An earlier question in the queue may have decided this one.
    const status = statusOfAll(service, site, kinds);
    if (status !== undefined) {
      return status;
    }
    if (options.isLocked() || !isAlive()) {
      return false;
    }
    const open = kinds.filter(
      kind => statusOf(keyOf(service, site, kind)) === undefined,
    );
    const answer = await options.ask(site, open);
    if (options.isLocked()) {
      // Locked while the question was open: whoever answered had no password.
      return false;
    }
    for (const kind of open) {
      const key = keyOf(service, site, kind);
      if (answer === 'block') {
        decisions.set(key, 'block');
      } else if (answer !== 'allow') {
        notNow.add(key);
      } else if (kind !== 'screen') {
        decisions.set(key, 'allow');
      }
    }
    if (answer === 'allow' || answer === 'block') {
      try {
        options.save(Object.fromEntries(decisions));
      } catch {
        // Not saved: the answer still counts until Ferdium restarts.
      }
    }
    return answer === 'allow';
  };

  const request = (info: PermissionRequestInfo): Promise<boolean> => {
    const { permission, details } = info;
    const site = siteOf(details?.securityOrigin || details?.requestingUrl);
    if (!isGuardedPermission(permission) || site === null) {
      return Promise.resolve(false);
    }
    const kinds = kindsOf(permission, details?.mediaTypes);
    // One question at a time. A failed question counts as "no".
    const result = queue
      .then(() => askNow(info, site, kinds))
      .catch(() => false);
    queue = result;
    return result;
  };

  const check = ({
    service,
    permission,
    requestingOrigin,
    details,
  }: PermissionCheckInfo): boolean => {
    const site = siteOf(details?.securityOrigin || requestingOrigin);
    if (!isGuardedPermission(permission) || site === null) {
      return false;
    }
    const status = statusOfAll(
      service,
      site,
      kindsOf(permission, [details?.mediaType]),
    );
    if (status !== undefined) {
      return status;
    }
    // Undecided. Only navigator.permissions.query() carries embeddingOrigin. The clipboard stays
    // "denied" because clipboard code may trust the check alone.
    return (
      permission !== 'clipboard-read' && details?.embeddingOrigin !== undefined
    );
  };

  return { request, check };
};
