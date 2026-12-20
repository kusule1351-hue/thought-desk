<script lang="ts">
  import Icon from './Icon.svelte';
  import { editorsOf } from '../editor/open-editors';
  import { turnInto } from '../editor/blocks';
  import { store } from '../store.svelte';
  import { t } from '../i18n';

  let visible = $state(false);
  let bottom = $state(0);
  let version = $state(0);

  function editor() {
    const id = store.currentId;
    return id ? editorsOf(id)[0] : undefined;
  }

  function place() {
    const vv = window.visualViewport;
    if (!vv) {
      bottom = 0;
      return;
    }
    bottom = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
  }

  function editing(target: EventTarget | null) {
    const el = target as HTMLElement | null;
    if (el?.closest?.('.ProseMirror')) return true;
    const active = document.activeElement as HTMLElement | null;
    if (active?.closest?.('.ProseMirror')) return true;
    return !!editor()?.isFocused;
  }

  $effect(() => {
    const onFocus = (e: FocusEvent) => {
      visible = editing(e.target);
      place();
    };
    const onBlur = () => {
      requestAnimationFrame(() => {
        visible = editing(document.activeElement);
        place();
      });
    };
    const onView = () => {
      visible = editing(document.activeElement);
      place();
    };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    window.visualViewport?.addEventListener('resize', onView);
    window.visualViewport?.addEventListener('scroll', onView);
    return () => {
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onBlur);
      window.visualViewport?.removeEventListener('resize', onView);
      window.visualViewport?.removeEventListener('scroll', onView);
    };
  });

  const ed = $derived.by(() => {
    void version;
    return editor();
  });
  const active = $derived.by(() => {
    void version;
    const e = editor();
    return {
      bold: !!e?.isActive('bold'),
      italic: !!e?.isActive('italic'),
      underline: !!e?.isActive('underline'),
      h1: !!e?.isActive('heading', { level: 1 }),
      bullet: !!e?.isActive('bulletList'),
      todo: !!e?.isActive('taskList'),
    };
  });

  function run(fn: (e: NonNullable<ReturnType<typeof editor>>) => void) {
    const e = editor();
    if (!e) return;
    fn(e);
    version += 1;
  }

  function hide() {
    (document.activeElement as HTMLElement | null)?.blur();
    visible = false;
  }
</script>

{#if visible}
  <div class="keys" style:bottom="{bottom}px" role="toolbar" aria-label={t('shell.phone.keyboard')}>
    <button type="button" class:on={active.bold} disabled={!ed} aria-label={t('editor.bubble.bold')} onclick={() => run((e) => e.chain().focus().toggleBold().run())}>
      <Icon name="bold" />
    </button>
    <button type="button" class:on={active.italic} disabled={!ed} aria-label={t('editor.bubble.italic')} onclick={() => run((e) => e.chain().focus().toggleItalic().run())}>
      <Icon name="italic" />
    </button>
    <button type="button" class:on={active.underline} disabled={!ed} aria-label={t('editor.bubble.underline')} onclick={() => run((e) => e.chain().focus().toggleUnderline().run())}>
      <Icon name="underline" />
    </button>
    <button type="button" class:on={active.h1} disabled={!ed} aria-label={t('editor.blockType.h1')} onclick={() => run((e) => turnInto(e, active.h1 ? 'paragraph' : 'h1'))}>
      <Icon name="h1" />
    </button>
    <button type="button" class:on={active.bullet} disabled={!ed} aria-label={t('editor.blockType.bulletList')} onclick={() => run((e) => turnInto(e, 'bulletList'))}>
      <Icon name="list" />
    </button>
    <button type="button" class:on={active.todo} disabled={!ed} aria-label={t('editor.blockType.taskList')} onclick={() => run((e) => turnInto(e, 'taskList'))}>
      <Icon name="todo" />
    </button>
    <button type="button" class="done" aria-label={t('shell.phone.hideKeyboard')} onclick={hide}>
      <Icon name="keyboard" />
    </button>
  </div>
{/if}

<style>
  .keys {
    position: fixed;
    left: 0;
    right: 0;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 6px 8px calc(6px + env(safe-area-inset-bottom));
    background: color-mix(in srgb, var(--bg) 92%, transparent);
    backdrop-filter: blur(18px);
    box-shadow: 0 -1px 0 var(--hairline);
    z-index: 50;
  }
  button {
    width: 40px;
    height: 40px;
    border: 0;
    border-radius: 10px;
    background: transparent;
    color: inherit;
    display: grid;
    place-items: center;
  }
  button.on {
    background: rgb(127 127 127 / 0.16);
  }
  button:disabled {
    opacity: 0.35;
  }
  .done {
    margin-left: auto;
  }
</style>
