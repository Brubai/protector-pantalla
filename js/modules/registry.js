/**
 * Extensible Side-Panel Module Registry.
 * Any future module implements:
 *   { id, title, shortLabel, tag, mount(container, ctx), update(state, now, perfNow), unmount() }
 */

export class ModuleRegistry {
  constructor() {
    this.modules = [];
    this.byId = new Map();
  }

  register(mod) {
    this.modules.push(mod);
    this.byId.set(mod.id, mod);
    return this;
  }

  get(id) {
    return this.byId.get(id) || this.modules[0] || null;
  }

  all() {
    return this.modules;
  }

  nextId(currentId, delta = 1) {
    if (!this.modules.length) return null;
    const idx = this.modules.findIndex((m) => m.id === currentId);
    const next = (idx + delta + this.modules.length) % this.modules.length;
    return this.modules[next].id;
  }
}
