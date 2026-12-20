<script lang="ts">
  /** A table row on a closed iPhone, in a sheet: its name and every property, each editable, and the way into its page. */
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import RowProperties from './RowProperties.svelte';
  import { databases } from '../databases.svelte';
  import { store } from '../store.svelte';
  import { t } from '../i18n';

  let { rowId, fresh = false, onclose }: { rowId: string; fresh?: boolean; onclose: () => void } = $props();

  const page = $derived(store.byId.get(rowId));
  let input = $state<HTMLInputElement>();

  // A row deleted meanwhile (on another computer, say) takes its sheet with it.
  $effect(() => {
    if (!databases.rows[rowId]) onclose();
  });
  onMount(() => {
    if (fresh) input?.focus();
  });

  function open() {
    onclose();
    store.open(rowId);
  }
</script>

<Modal {onclose} label={page?.title || t('common.untitled')} phone="bottom">
  <header>
    <button type="button" onclick={open}><Icon name="expand" size={16} /> {t('common.actions.open')}</button>
    <button type="button" class="done" onclick={onclose}>{t('common.actions.done')}</button>
  </header>
  <div class="phone-row">
    <input
      bind:this={input}
      value={page?.title ?? ''}
      placeholder={t('common.untitled')}
      oninput={(e) => store.update(rowId, { title: e.currentTarget.value })}
      enterkeyhint="done"
      onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      aria-label={t('dbViews.titleField')}
    />
    <RowProperties {rowId} />
  </div>
</Modal>

<style>
  header {
    flex: none;
    display: flex;
    justify-content: space-between;
    padding: 4px 16px 0;
  }
  header button {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 44px;
    height: 44px;
    font-size: 16px;
    color: var(--text);
  }
  header button:active {
    opacity: 0.5;
  }
  .done {
    justify-content: flex-end;
    font-weight: var(--fw-650);
  }
  .phone-row {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 4px 16px 16px;
  }
  input {
    width: 100%;
    height: 44px;
    border: none;
    outline: none;
    background: transparent;
    font-size: 22px;
    font-weight: var(--fw-700);
    letter-spacing: -0.02em;
    color: var(--text);
  }
  input::placeholder {
    color: var(--text-4);
  }
  .phone-row :global(.props) {
    margin: 4px 0 0;
    padding: 0;
    box-shadow: none;
  }
  /* The database is the screen behind the sheet. */
  .phone-row :global(.props .db-link) {
    display: none;
  }
  .phone-row :global(.props .prop) {
    min-height: 44px;
    box-shadow: inset 0 -0.5px 0 var(--separator);
  }
  .phone-row :global(.props .name) {
    width: 128px;
    height: 44px;
  }
  .phone-row :global(.props .value) {
    min-height: 44px;
  }
  .phone-row :global(.props .add) {
    height: 44px;
  }
</style>
