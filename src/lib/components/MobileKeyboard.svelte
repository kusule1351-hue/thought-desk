<script lang="ts">
  /**
   * The iPhone's formatting bar, flush on top of the software keyboard while a
   * note is being typed in: text styles and block types, which scroll, and a
   * key at the end that puts the keyboard away.
   */
  import type { Editor } from '@tiptap/core';
  import Icon from './Icon.svelte';
  import { currentKind, KINDS, turnInto, type BlockKind } from '../editor/blocks';
  import { editorsOf } from '../editor/open-editors';
  import { phone } from '../phone.svelte';
  import { split } from '../split.svelte';
  import { store } from '../store.svelte';
  import { t } from '../i18n';

  const BLOCKS = KINDS.filter((k) => k.kind !== 'paragraph');

  /** The editor being typed in (either side of a split view), or none. */
  let editor = $state.raw<Editor | null>(null);
  let version = $state(0);

  function find(): Editor | null {
    const active = document.activeElement;
    if (!active?.closest('.ProseMirror')) return null;
    const open = [store.currentId, split.pageId].flatMap((id) => (id ? editorsOf(id) : []));
    return open.find((e) => e.view.dom.contains(active)) ?? null;
  }

  $effect(() => {
    const look = () => (editor = find());
    // Focus moving between two fields leaves the first before it reaches the second.
    const later = () => requestAnimationFrame(look);
    document.addEventListener('focusin', look);
    document.addEventListener('focusout', later);
    return () => {
      document.removeEventListener('focusin', look);
      document.removeEventListener('focusout', later);
    };
  });

  // The lit buttons follow the caret.
  $effect(() => {
    const e = editor;
    if (!e) return;
    const changed = () => version++;
    e.on('transaction', changed);
    return () => void e.off('transaction', changed);
  });

  const on = $derived.by(() => {
    void version;
    return {
      bold: !!editor?.isActive('bold'),
      italic: !!editor?.isActive('italic'),
      underline: !!editor?.isActive('underline'),
      kind: editor ? currentKind(editor) : ('paragraph' as BlockKind),
    };
  });

  /** Pressing a key mustn't take the focus, which would put the keyboard away. */
  const keep = (e: MouseEvent) => e.preventDefault();
</script>

{#if editor}
  {@const e = editor}
  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_interactive_supports_focus -->
  <div class="keys" class:up={phone.keyboard > 0} style:bottom="{phone.keyboard}px" role="toolbar" aria-label={t('shell.phone.keyboard')} onmousedown={keep}>
    <div class="scroll">
      <button type="button" class:on={on.bold} aria-pressed={on.bold} aria-label={t('editor.bubble.bold')} onclick={() => e.chain().focus().toggleBold().run()}><Icon name="bold" size={18} /></button>
      <button type="button" class:on={on.italic} aria-pressed={on.italic} aria-label={t('editor.bubble.italic')} onclick={() => e.chain().focus().toggleItalic().run()}><Icon name="italic" size={18} /></button>
      <button type="button" class:on={on.underline} aria-pressed={on.underline} aria-label={t('editor.bubble.underline')} onclick={() => e.chain().focus().toggleUnderline().run()}><Icon name="underline" size={18} /></button>
      <span class="rule"></span>
      {#each BLOCKS as b (b.kind)}
        <button type="button" class:on={on.kind === b.kind} aria-pressed={on.kind === b.kind} aria-label={b.label} onclick={() => turnInto(e, on.kind === b.kind ? 'paragraph' : b.kind)}><Icon name={b.icon} size={18} /></button>
      {/each}
    </div>
    <button type="button" class="done" aria-label={t('shell.phone.hideKeyboard')} onclick={() => e.commands.blur()}><Icon name="keyboard" size={19} /></button>
  </div>
{/if}

<style>
  .keys {
    position: fixed;
    left: 0;
    right: 0;
    z-index: 50;
    display: flex;
    /* Over a hardware keyboard nothing covers the home indicator, so it keeps clear of that. */
    padding: 0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
    background: var(--bg-elevated);
    box-shadow: 0 -0.5px 0 var(--separator-strong);
  }
  .keys.up {
    padding-bottom: 0;
  }
  .scroll {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    padding-left: 4px;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
  }
  .scroll::-webkit-scrollbar {
    display: none;
  }
  button {
    position: relative;
    flex: none;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    isolation: isolate;
    color: var(--text);
  }
  button.on::before {
    content: '';
    position: absolute;
    inset: 4px;
    z-index: -1;
    border-radius: var(--r-sm);
    background: var(--fill-3);
  }
  button:active {
    opacity: 0.5;
  }
  .rule {
    flex: none;
    width: 0.5px;
    height: 20px;
    margin: 0 4px;
    background: var(--separator-strong);
  }
  .done {
    box-shadow: -0.5px 0 0 var(--separator-strong);
  }
</style>
