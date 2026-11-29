<script lang="ts">
  /**
   * The mark of where notes come from, in one colour that follows the theme
   * (`currentColor`): Obsidian's mark, Notion's N, and the Markdown mark for
   * any folder of notes. Plain vector shapes, so each stays sharp at any size. Obsidian and Notion are other companies' trademarks, shown
   * only to name where notes come from.
   */
  import type { SourceKind } from './notion';

  let { kind, size = 28 }: { kind: SourceKind; size?: number } = $props();

  /**
   * How much of the box the drawing fills, by its shape: Obsidian's mark is
   * taller than it is wide, so it takes a little more to read as large as the
   * N. Always whole pixels, with an even margin, so it sits on the pixel grid
   * and stays sharp (in a 28 box: Obsidian 26, Notion 24, Markdown 26 × 16).
   */
  const FILL: Record<SourceKind, number> = { obsidian: 0.9, notion: 0.86, markdown: 0.94 };
  const inner = $derived(size - 2 * Math.round((size * (1 - FILL[kind])) / 2));
  /** The Markdown mark is wide (208 × 128): its height follows its width, again on whole pixels. */
  const tall = $derived(kind === 'markdown' ? inner - 2 * Math.round((inner - (inner * 128) / 208) / 2) : inner);
</script>

<span class="mark {kind}" style:--size="{size}px" style:--w="{inner}px" style:--h="{tall}px" aria-hidden="true">
  {#if kind === 'obsidian'}
    <!-- Obsidian's own mark, in one colour (Simple Icons). -->
    <svg viewBox="0 0 24 24">
      <path
        d="M19.355 18.538a68.967 68.959 0 0 0 1.858-2.954.81.81 0 0 0-.062-.9c-.516-.685-1.504-2.075-2.042-3.362-.553-1.321-.636-3.375-.64-4.377a1.707 1.707 0 0 0-.358-1.05l-3.198-4.064a3.744 3.744 0 0 1-.076.543c-.106.503-.307 1.004-.536 1.5-.134.29-.29.6-.446.914l-.31.626c-.516 1.068-.997 2.227-1.132 3.59-.124 1.26.046 2.73.815 4.481.128.011.257.025.386.044a6.363 6.363 0 0 1 3.326 1.505c.916.79 1.744 1.922 2.415 3.5zM8.199 22.569c.073.012.146.02.22.02.78.024 2.095.092 3.16.29.87.16 2.593.64 4.01 1.055 1.083.316 2.198-.548 2.355-1.664.114-.814.33-1.735.725-2.58l-.01.005c-.67-1.87-1.522-3.078-2.416-3.849a5.295 5.295 0 0 0-2.778-1.257c-1.54-.216-2.952.19-3.84.45.532 2.218.368 4.829-1.425 7.531zM5.533 9.938c-.023.1-.056.197-.098.29L2.82 16.059a1.602 1.602 0 0 0 .313 1.772l4.116 4.24c2.103-3.101 1.796-6.02.836-8.3-.728-1.73-1.832-3.081-2.55-3.831zM9.32 14.01c.615-.183 1.606-.465 2.745-.534-.683-1.725-.848-3.233-.716-4.577.154-1.552.7-2.847 1.235-3.95.113-.235.223-.454.328-.664.149-.297.288-.577.419-.86.217-.47.379-.885.46-1.27.08-.38.08-.72-.014-1.043-.095-.325-.297-.675-.68-1.06a1.6 1.6 0 0 0-1.475.36l-4.95 4.452a1.602 1.602 0 0 0-.513.952l-.427 2.83c.672.59 2.328 2.316 3.335 4.711.09.21.175.43.253.653z"
      />
    </svg>
  {:else if kind === 'notion'}
    <svg viewBox="0 0 24 24">
      <path
        d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.981-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.935-.56.935-1.167V6.354c0-.606-.233-.933-.748-.887l-15.177.887c-.56.047-.747.327-.747.933zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952L12.21 19s0 .84-1.168.84l-3.222.186c-.093-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.139c-.093-.514.28-.887.747-.933zM1.936 1.035l13.31-.98c1.634-.14 2.055-.047 3.082.7l4.249 2.986c.7.513.934.653.934 1.213v16.378c0 1.026-.373 1.634-1.68 1.726l-15.458.934c-.98.047-1.448-.093-1.962-.747l-3.129-4.06c-.56-.747-.793-1.306-.793-1.866V2.667c0-.839.374-1.54 1.447-1.632z"
      />
    </svg>
  {:else}
    <!-- The Markdown mark: an M and an arrow down, in a frame. -->
    <svg viewBox="0 0 208 128">
      <rect class="frame" x="7" y="7" width="194" height="114" rx="14" />
      <path d="M30 98V30h20l20 25 20-25h20v68H90V59L70 84 50 59v39zm125 0-30-33h20V30h20v35h20z" />
    </svg>
  {/if}
</span>

<style>
  .mark {
    flex: none;
    display: grid;
    place-items: center;
    width: var(--size);
    height: var(--size);
    color: var(--text);
  }
  svg {
    fill: currentColor;
    display: block;
    width: var(--w);
    height: var(--h);
  }
  .frame {
    fill: none;
    stroke: currentColor;
    stroke-width: 12;
  }
</style>
