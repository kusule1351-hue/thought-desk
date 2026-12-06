/** The canvas page (and everything it brings) is loaded the first time a canvas is shown. */
import type { Component } from 'svelte';
import type { PageMeta } from '../types';
import { ui } from '../ui.svelte';

class CanvasLoader {
  view = $state.raw<Component<{ page: PageMeta }> | null>(null);
  #loading = false;

  load() {
    if (this.view || this.#loading) return;
    this.#loading = true;
    import('./CanvasView.svelte')
      .then((m) => (this.view = m.default))
      .catch((e) => {
        this.#loading = false;
        ui.error(e);
      });
  }
}

export const canvasLoader = new CanvasLoader();
