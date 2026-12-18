// Test for the Password Lock inactivity timer patch.
//
// Runs the timer code taken from the REAL files (patched and original SettingsStore.ts) on a
// simulated clock and window, and checks:
//   1. Patched code never locks while the window has focus.
//   2. With all window events delivered, patched code locks exactly N minutes after the window
//      lost focus, for every period without focus longer than N (and only then).
//   3. With window events lost, patched code is locked no later than N minutes + one 30 s check
//      after the window lost focus.
//   4. Every original lock that the setting calls for (window out of focus for the full N
//      minutes before it) is also a patched lock, at the same time or earlier.
//   5. Patched code never has more than one inactivity timer waiting.
//   6. No lock and no timer when the inactivity lock is 0 or Password Lock is off.
// It also confirms that the ORIGINAL code shows the bug (lock while the window has focus), so the
// test can tell the two apart.
//
// Usage: node test.js <patched SettingsStore.ts> [<original SettingsStore.ts>]
'use strict';

const fs = require('fs');
const path = require('path');
const { PATCHED, ORIGINAL } = require(path.join(__dirname, 'apply.js'));

const START = '    // Inactivity lock timer';
const END = "    ipcRenderer.on('appSettings'";

function extractBlock(file) {
  const src = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const a = src.indexOf(START);
  const b = src.indexOf(END, a);
  if (a < 0 || b < 0 || src.indexOf(START, a + 1) >= 0) {
    throw new Error(`timer code markers not found exactly once in ${file}`);
  }
  return src.slice(a, b);
}

const N_MIN = 2;
const N = N_MIN * 60 * 1000;
const POLL_MAX = 30 * 1000;

// ---- simulated clock, window and store -------------------------------------------------------
function makeWorld(code, settings) {
  const w = {
    now: 0,
    queue: [],
    seq: 0,
    timeouts: new Set(),
    maxTimeouts: 0,
    intervals: [],
    focused: true,
    handlers: { blur: [], focus: [] },
    locks: [], // [time, focusedAtThatTime]
    unlocks: [],
  };
  const push = (t, fn, kind, id) => w.queue.push({ t, fn, kind, id: id ?? ++w.seq, order: ++w.seq });
  const fakeSetTimeout = (fn, ms) => {
    const id = ++w.seq;
    w.timeouts.add(id);
    w.maxTimeouts = Math.max(w.maxTimeouts, w.timeouts.size);
    push(w.now + Math.max(0, Number(ms) || 0), fn, 'timeout', id);
    return id;
  };
  const fakeClearTimeout = id => {
    w.timeouts.delete(id);
    w.queue = w.queue.filter(e => !(e.kind === 'timeout' && e.id === id));
  };
  const fakeSetInterval = (fn, ms) => {
    w.intervals.push(ms);
    const tick = () => {
      fn();
      push(w.now + ms, tick, 'interval');
    };
    push(w.now + ms, tick, 'interval');
    return -1;
  };
  const win = {
    on: (name, fn) => w.handlers[name].push(fn),
    isFocused: () => w.focused,
  };
  const store = {
    all: { app: { ...settings, locked: false } },
    actions: {
      settings: {
        update: ({ type, data }) => {
          if (type === 'app' && data.locked === true) {
            w.locks.push([w.now, w.focused]);
            store.all.app.locked = true;
          }
        },
      },
    },
  };
  const fakeDate = { now: () => w.now };
  // eslint-disable-next-line no-new-func
  const run = new Function('getCurrentWindow', 'setTimeout', 'clearTimeout', 'setInterval', 'Date', code);
  run.call(store, () => win, fakeSetTimeout, fakeClearTimeout, fakeSetInterval, fakeDate);

  w.store = store;
  w.at = (t, fn) => push(t, fn, 'user');
  w.emit = name => w.handlers[name].forEach(h => h());
  w.runUntil = end => {
    for (;;) {
      w.queue.sort((x, y) => x.t - y.t || x.order - y.order);
      const e = w.queue[0];
      if (!e || e.t > end) break;
      w.queue.shift();
      w.now = e.t;
      if (e.kind === 'timeout') w.timeouts.delete(e.id);
      e.fn();
    }
    w.now = end;
  };
  w.lockedAt = t => {
    const lastLock = Math.max(-1, ...w.locks.filter(l => l[0] <= t).map(l => l[0]));
    if (lastLock < 0) return false;
    return !w.unlocks.some(u => u > lastLock && u <= t);
  };
  return w;
}

// ---- scenarios ------------------------------------------------------------------------------
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A user timeline: alternating focused / unfocused segments, starting focused at 0.
function randomScenario(seed, { drop, dup }) {
  const r = rng(seed);
  const len = () => {
    const k = r();
    if (k < 0.4) return 1000 + Math.floor(r() * 29000); // 1-30 s
    if (k < 0.75) return 30000 + Math.floor(r() * 150000); // 30 s - 3 min
    return 180000 + Math.floor(r() * 420000); // 3-10 min
  };
  const segs = [];
  let t = 0;
  let focused = true;
  while (t < 60 * 60 * 1000) {
    const l = len();
    const s = { a: t, b: t + l, focused, delivered: t === 0 || r() >= drop, dups: [] };
    if (!focused && r() < dup) {
      const n = 1 + Math.floor(r() * 3);
      for (let i = 0; i < n; i++) s.dups.push(t + 1 + Math.floor(r() * (l - 2)));
    }
    segs.push(s);
    t += l;
    focused = !focused;
  }
  return { segs, end: t };
}

function play(code, scen, settings = { isLockingFeatureEnabled: true, inactivityLock: N_MIN }) {
  const w = makeWorld(code, settings);
  const lockedAtStart = [];
  scen.segs.forEach((s, i) => {
    if (s.a === 0) return; // start: window already focused, no event
    w.at(s.a, () => {
      w.focused = s.focused;
      if (s.focused && s.b - s.a > 3000) {
        // The user unlocks 3 s after coming back, if the app is locked.
        w.at(s.a + 3000, () => {
          if (w.store.all.app.locked && w.focused) {
            w.store.all.app.locked = false;
            w.unlocks.push(w.now);
          }
        });
      }
      if (!s.focused) lockedAtStart[i] = w.store.all.app.locked;
      if (s.delivered) w.emit(s.focused ? 'focus' : 'blur');
    });
    for (const d of s.dups) w.at(d, () => w.emit('blur'));
  });
  w.runUntil(scen.end);
  w.lockedAtStart = lockedAtStart;
  return w;
}

// ---- checks ---------------------------------------------------------------------------------
const failures = [];
const fail = msg => {
  if (failures.length < 25) console.error(`FAIL: ${msg}`);
  failures.push(msg);
};

function checkRun(label, scen, pw, ow, noDrops) {
  // 1. never lock while focused
  for (const [t, f] of pw.locks) if (f) fail(`${label}: patched locked at ${t} ms while the window had focus`);
  // 5. at most one waiting timer
  if (pw.maxTimeouts > 1) fail(`${label}: patched had ${pw.maxTimeouts} timers waiting`);
  for (const ms of pw.intervals) if (ms > POLL_MAX) fail(`${label}: check interval ${ms} ms > 30 s`);

  scen.segs.forEach((s, i) => {
    if (s.focused) return;
    const longEnough = s.b - s.a > N + 2;
    if (noDrops) {
      // 2. exact: one lock at a + N for each long period (unless already locked at its start)
      const inSeg = pw.locks.filter(([t]) => t >= s.a && t < s.b).map(([t]) => t);
      const expect = longEnough && !pw.lockedAtStart[i] ? [s.a + N] : [];
      if (s.b - s.a > N - 2 && s.b - s.a <= N + 2) return; // edge tie, skip
      if (JSON.stringify(inSeg) !== JSON.stringify(expect)) {
        fail(`${label}: period ${s.a}-${s.b} locks ${JSON.stringify(inSeg)}, expected ${JSON.stringify(expect)}`);
      }
    } else if (s.b - s.a > N + POLL_MAX + 2 && !pw.lockedAtStart[i]) {
      // 3. bounded: locked by a + N + 30 s
      if (!pw.lockedAt(s.a + N + POLL_MAX)) fail(`${label}: period ${s.a}-${s.b} not locked by a+N+30s`);
    }
  });

  // 4. every original lock that the setting calls for is also a patched lock by then
  if (noDrops) {
    for (const [t, f] of ow.locks) {
      if (f) continue;
      const seg = scen.segs.find(s => t >= s.a && t < s.b);
      if (!seg || seg.focused || t - seg.a < N) continue; // not a lock the setting calls for
      if (!pw.lockedAt(t)) fail(`${label}: original locked at ${t} (setting calls for it), patched not locked`);
    }
  }
}

function main() {
  const patchedFile = process.argv[2];
  const originalFile = process.argv[3];
  if (!patchedFile) {
    console.error('usage: node test.js <patched SettingsStore.ts> [<original SettingsStore.ts>]');
    process.exit(2);
  }
  const patched = extractBlock(patchedFile);
  if (patched !== PATCHED + '\n') fail('patched file does not hold the exact patched timer code');
  const original = originalFile ? extractBlock(originalFile) : ORIGINAL + '\n';
  if (original !== ORIGINAL + '\n') fail('original file does not hold the expected upstream timer code');

  // Fixed scenarios (times in ms; segments alternate focused / unfocused from a focused start)
  const fixed = (lens, opts = {}) => {
    const segs = [];
    let t = 0;
    lens.forEach((l, i) => {
      segs.push({ a: t, b: t + l, focused: i % 2 === 0, delivered: !(opts.dropAt || []).includes(i), dups: (opts.dups || {})[i] || [] });
      t += l;
    });
    return { segs, end: t };
  };
  // A: double blur, back in focus, stays in focus for 10 min (the reported bug)
  const A = fixed([1000, 20000, 600000], { dups: { 1: [11000] } });
  const oA = play(original, A);
  const pA = play(patched, A);
  const oBug = oA.locks.some(([, f]) => f);
  console.log(`A double blur: original locks while focused: ${oBug} | patched locks: ${pA.locks.length}`);
  if (!oBug) fail('A: original code did not show the bug (test cannot tell the codes apart)');
  if (pA.locks.length) fail('A: patched code locked');
  // B: away 5 min, events delivered
  const B = fixed([1000, 300000, 1000]);
  const pB = play(patched, B);
  const oB = play(original, B);
  console.log(`B away 5 min: original lock at ${oB.locks.map(l => l[0])} | patched lock at ${pB.locks.map(l => l[0])}`);
  if (pB.locks.length !== 1 || pB.locks[0][0] !== 1000 + N) fail('B: patched did not lock at exactly N');
  // C: away 5 min, blur event lost
  const C = fixed([1000, 300000, 1000], { dropAt: [1] });
  const pC = play(patched, C);
  const oC = play(original, C);
  console.log(`C blur lost: original locks: ${oC.locks.length} | patched lock at ${pC.locks.map(l => l[0])}`);
  if (!pC.lockedAt(1000 + N + POLL_MAX)) fail('C: patched not locked by N + 30 s');
  // D: back 1 s before N
  const D = fixed([1000, N - 1000, 60000]);
  const pD = play(patched, D);
  if (pD.locks.length) fail('D: patched locked before N');
  // E: inactivity lock 0, and Password Lock off
  const E = fixed([1000, 600000, 1000]);
  for (const s of [
    { isLockingFeatureEnabled: true, inactivityLock: 0 },
    { isLockingFeatureEnabled: false, inactivityLock: N_MIN },
  ]) {
    const pE = play(patched, E, s);
    if (pE.locks.length || pE.maxTimeouts) fail(`E: lock or timer with ${JSON.stringify(s)}`);
  }

  // Random scenarios
  let runs = 0;
  let removedFocusedLocks = 0;
  let earlyOriginalLocks = 0;
  for (let seed = 1; seed <= 1500; seed++) {
    for (const opts of [
      { drop: 0, dup: 0 },
      { drop: 0, dup: 0.5 },
      { drop: 0.2, dup: 0.3 },
    ]) {
      const scen = randomScenario(seed * 7 + opts.drop * 1000 + opts.dup * 100, opts);
      const pw = play(patched, scen);
      const ow = play(original, scen);
      checkRun(`seed ${seed} ${JSON.stringify(opts)}`, scen, pw, ow, opts.drop === 0);
      for (const [t, f] of ow.locks) {
        if (f) removedFocusedLocks++;
        else {
          const seg = scen.segs.find(s => t >= s.a && t < s.b);
          if (seg && t - seg.a < N) earlyOriginalLocks++;
        }
      }
      runs++;
    }
  }
  console.log(`Random runs: ${runs} (60 simulated minutes each, inactivity lock ${N_MIN} min)`);
  console.log(`Original locks while the window had focus (patched: none): ${removedFocusedLocks}`);
  console.log(`Original locks with less than ${N_MIN} min out of focus (bug side effect): ${earlyOriginalLocks}`);
  if (failures.length) {
    console.error(`${failures.length} check(s) failed`);
    process.exit(1);
  }
  console.log('Inactivity lock patch: all checks passed');
}

main();
