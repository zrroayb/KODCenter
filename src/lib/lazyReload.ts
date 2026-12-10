import { lazy, type ComponentType } from "react";

// After a deploy the old page asks for screen chunks that no longer exist (404 on
// /assets/ChartView-<oldhash>.js) and the screen crashed. Reload once to get the new build;
// a flag stops a reload loop if the chunk is really broken.
const FLAG = "kod.chunkReload";

export function lazyWithReload<T extends ComponentType<any>>(loader: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      const module = await loader();
      try { sessionStorage.removeItem(FLAG); } catch { /* storage blocked */ }
      return module;
    } catch (error) {
      let reloaded = false;
      try { reloaded = sessionStorage.getItem(FLAG) === "1"; sessionStorage.setItem(FLAG, "1"); } catch { reloaded = true; }
      if (!reloaded) {
        window.location.reload();
        return new Promise<{ default: T }>(() => undefined);
      }
      throw error;
    }
  });
}
