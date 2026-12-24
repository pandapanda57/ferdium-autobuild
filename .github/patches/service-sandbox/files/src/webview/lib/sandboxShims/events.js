// Added by ferdium-autobuild (see .github/patches/service-sandbox). Not part of official Ferdium.
// Stand-in for "events" inside the bundled service script (needed by electron-find).
class EventEmitter {
  constructor() {
    this.listenersByName = new Map();
  }

  on(name, listener) {
    const listeners = this.listenersByName.get(name) || [];
    this.listenersByName.set(name, [...listeners, listener]);
    return this;
  }

  once(name, listener) {
    const wrapper = (...args) => {
      this.removeListener(name, wrapper);
      listener.apply(this, args);
    };
    return this.on(name, wrapper);
  }

  removeListener(name, listener) {
    const listeners = this.listenersByName.get(name) || [];
    this.listenersByName.set(
      name,
      listeners.filter(item => item !== listener),
    );
    return this;
  }

  emit(name, ...args) {
    const listeners = this.listenersByName.get(name) || [];
    for (const listener of listeners) {
      listener.apply(this, args);
    }
    return listeners.length > 0;
  }
}

module.exports = EventEmitter;
