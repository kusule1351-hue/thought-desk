import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import type {
  Assignment,
  AssignmentPatch,
  CalEvent,
  Course,
  CoursePatch,
  OccurrencePage,
  Reminder,
  Card,
  CardReview,
  Deck,
  DataInfo,
  BackupStatus,
  EventPatch,
  ExportEntry,
  FileMeta,
  FileUsage,
  Tag,
  Todo,
  Page,
  PageMeta,
  PagePatch,
  SearchHit,
  TrashTable,
  CreatedRow,
  DatabaseSchema,
  DbRow,
  Automation,
  DbView,
  NewRow,
  Property,
  CellValue,
  Chat,
  ChatMeta,
} from './types';

export type { Chat, ChatMeta };
import type { FilesTodo, IngestItem, OutRecord, OutText, SyncStatus, TextCommit, TextRead, TextTodo } from './sync/types';

/** What an import found in the folder or zip chosen (import.rs). */
export interface ImportFolder {
  name: string;
  files: { path: string; size: number }[];
  /** The folder is an Obsidian vault (it has `.obsidian` in it). */
  obsidian: boolean;
  /** What a zip held that stayed in it: `unsafe`, `tooLarge`, `tooDeep` or `unreadable`. */
  skipped: { path: string; reason: string }[];
}

export const api = {
  listPages: () => invoke<PageMeta[]>('list_pages'),
  getPage: (id: string) => invoke<Page>('get_page', { id }),
  /** `kind`: '' for a page, 'canvas' for a board (docs/canvas.md). */
  createPage: (parentId: string | null, index: number | null = null, title = '', icon = '', kind: '' | 'canvas' = '') =>
    invoke<PageMeta>('create_page', kind ? { parentId, index, title, icon, kind } : { parentId, index, title, icon }),
  updatePage: (id: string, patch: PagePatch) => invoke<number>('update_page', { id, patch }),
  movePage: (id: string, parentId: string | null, index: number) =>
    invoke<void>('move_page', { id, parentId, index }),
  duplicatePage: (id: string) => invoke<PageMeta>('duplicate_page', { id }),
  trashPage: (id: string) => invoke<number>('trash_page', { id }),
  restorePage: (id: string) => invoke<void>('restore_page', { id }),
  deletePage: (id: string) => invoke<void>('delete_page', { id }),
  emptyTrash: () => invoke<void>('empty_trash'),
  search: (query: string, limit = 30) => invoke<SearchHit[]>('search', { query, limit }),
  /** Bodies of many pages at once (gone ones left out), for the workspace export. */
  /** Shares a page live in `room` (its invite code), or (null) stops sharing it here. */
  setPageShared: (id: string, room: string | null) => invoke<void>('set_page_shared', { id, room }),
  /** A shared page's Yjs state (empty when none is kept yet). */
  getPageYjs: (id: string) => invoke<ArrayBuffer>('get_page_yjs', { id }),
  savePageYjs: (id: string, state: Uint8Array) => invoke<void>('save_page_yjs', state, { headers: { 'x-id': id } }),
  pageContents: (ids: string[]) => invoke<{ id: string; content: string }[]>('page_contents', { ids }),
  /** Makes a new folder in Downloads for the workspace export; returns its path. */
  exportBegin: (name: string) => invoke<string>('export_begin', { name }),
  /** Writes texts, or copies library files, into the export folder. */
  exportWrite: (entries: ExportEntry[]) => invoke<void>('export_write', { entries }),
  exportReveal: () => invoke<void>('export_reveal'),
  /** Starts an import from a folder: its name, and every file in it (hidden ones left out) as paths from it. */
  importBegin: (dir: string) => invoke<ImportFolder>('import_begin', { dir }),
  /** Starts an import from a Notion export's zip: unpacks it (zips inside it too, once) and lists what it held. */
  importBeginZip: (path: string) => invoke<ImportFolder>('import_begin_zip', { path }),
  /** Ends the import under way: an export being unpacked stops, and what was unpacked is removed. */
  importEnd: () => invoke<void>('import_end'),
  /** The text of files in that folder, in order (null for one that can't be read or is too long to be a note). */
  importRead: (paths: string[]) => invoke<(string | null)[]>('import_read', { paths }),
  /** Copies a file of that folder (a picture a note shows) into the library. */
  importAttach: (path: string) => invoke<FileMeta>('import_attach', { path }),
  exportMarkdown: (title: string, markdown: string) =>
    invoke<string>('export_markdown', { title, markdown }),
  dataInfo: () => invoke<DataInfo>('data_info'),
  /** Starts the one-time listener a Google or GitHub sign-in comes back to; returns its port. */
  /** `state`: a secret for this one sign-in; the listener takes only the return that carries it (auth.rs). */
  authListen: (state: string) => invoke<number>('auth_listen', { state }),
  /** A system notification, for news while the window is in the background. */
  notify: (title: string, body: string) => invoke<void>('notify', { title, body }),
  /** The sign-in, kept encrypted by Windows in the app's own folder (secrets.rs). */
  secretGet: (name: string) => invoke<string | null>('secret_get', { name }),
  secretSet: (name: string, value: string) => invoke<void>('secret_set', { name, value }),
  secretRemove: (name: string) => invoke<void>('secret_remove', { name }),
  /** What a folder holds before keeping notes there. */
  dataFolderCheck: (dir: string) => invoke<{ hasNotes: boolean; modified: number | null; cloud: string | null }>('data_folder_check', { dir }),
  /** Keeps notes in `dir` from the next start: a copy of these, or the notes it has. */
  dataFolderMove: (dir: string, openExisting: boolean) => invoke<void>('data_folder_move', { dir, openExisting }),
  /** Keeps notes in Thought Desk's own folder again from the next start. */
  dataFolderReset: () => invoke<void>('data_folder_reset'),
  /** The backups of the database the app makes by itself, and how the last one went. */
  backupStatus: () => invoke<BackupStatus>('backup_status'),
  /** Opens the backups folder in the system's file manager. */
  backupReveal: () => invoke<void>('backup_reveal'),
  /** Has a backup take the notes' place at the next start; the notes open now are set aside then. */
  backupRestore: (name: string) => invoke<void>('backup_restore', { name }),

  /** Adds a file to the library (bytes are copied into the data folder). */
  async saveFile(file: Blob, name: string): Promise<FileMeta> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Header values must be ASCII, so the name travels percent-encoded.
    return invoke<FileMeta>('save_file', bytes, {
      headers: { 'x-name': encodeURIComponent(name), 'x-mime': encodeURIComponent(file.type) },
    });
  },
  listFiles: () => invoke<FileMeta[]>('list_files'),
  updateFile: (id: string, patch: { name?: string }) => invoke<FileMeta>('update_file', { id, patch }),
  fileUsage: () => invoke<FileUsage[]>('file_usage'),
  openFile: (id: string) => invoke<void>('open_file', { id }),
  revealFile: (id: string) => invoke<void>('reveal_file', { id }),
  exportFile: (id: string) => invoke<string>('export_file', { id }),

  listCourses: () => invoke<Course[]>('list_courses'),
  createCourse: (name: string, color: string) => invoke<Course>('create_course', { name, color }),
  updateCourse: (id: string, patch: CoursePatch) => invoke<Course>('update_course', { id, patch }),
  /** Puts the courses in this order (every course's id). */
  reorderCourses: (ids: string[]) => invoke<void>('reorder_courses', { ids }),
  deleteCourse: (id: string) => invoke<void>('delete_course', { id }),

  listAssignments: () => invoke<Assignment[]>('list_assignments'),
  createAssignment: (input: AssignmentPatch) => invoke<Assignment>('create_assignment', { input }),
  updateAssignment: (id: string, patch: AssignmentPatch) => invoke<Assignment>('update_assignment', { id, patch }),

  listEvents: () => invoke<CalEvent[]>('list_events'),
  createEvent: (input: EventPatch) => invoke<CalEvent>('create_event', { input }),
  updateEvent: (id: string, patch: EventPatch) => invoke<CalEvent>('update_event', { id, patch }),

  listTags: () => invoke<Tag[]>('list_tags'),
  setItemTags: (table: TrashTable, id: string, tags: string[]) => invoke<string[]>('set_item_tags', { table, id, tags }),
  setTagColor: (name: string, color: string) => invoke<void>('set_tag_color', { name, color }),
  /** Renames a tag everywhere, or deletes it with `to = null`. */
  renameTag: (from: string, to: string | null) => invoke<void>('rename_tag', { from, to }),
  backlinks: (id: string) => invoke<string[]>('backlinks', { id }),
  /** Every link from one live page to another, as [from, to] page ids. */
  linkGraph: () => invoke<[string, string][]>('link_graph'),
  /** How many words each live page has, as [page id, words]; pages with none are left out. */
  pageWords: () => invoke<[string, number][]>('page_words'),
  /** A number of this workspace's own that never changes, for the shape of its galaxy. */
  galaxySeed: () => invoke<number>('galaxy_seed'),
  listTodos: () => invoke<Todo[]>('list_todos'),
  setTodo: (pageId: string, index: number, key: string, checked: boolean) =>
    invoke<number>('set_todo', { pageId, index, key, checked }),
  listOccurrencePages: () => invoke<OccurrencePage[]>('list_occurrence_pages'),
  setOccurrencePage: (eventId: string, date: string, pageId: string) =>
    invoke<void>('set_occurrence_page', { eventId, date, pageId }),
  setReminders: (list: Reminder[]) => invoke<void>('set_reminders', { list }),
  listCards: () => invoke<Card[]>('list_cards'),
  listDecks: (today: string) => invoke<Deck[]>('list_decks', { today }),
  /** How many studied cards come due on each of `days` ("YYYY-MM-DD"), in that order. */
  cardSchedule: (days: string[]) => invoke<number[]>('card_schedule', { days }),
  saveReview: (pageId: string, cardId: string, review: CardReview) => invoke<void>('save_review', { pageId, cardId, review }),
  /** Undoes a card's only review (it's new again). */
  forgetReview: (pageId: string, cardId: string) => invoke<void>('forget_review', { pageId, cardId }),
  resetReviews: (pageId: string) => invoke<void>('reset_reviews', { pageId }),
  /** Saves an exported document to Downloads; returns its path. */
  exportDocument: (name: string, ext: 'docx' | 'md' | 'html' | 'csv' | 'png' | 'canvas', bytes: Uint8Array) =>
    invoke<string>('export_document', bytes, {
      headers: { 'x-name': encodeURIComponent(name), 'x-ext': ext },
    }),
  /** Saves the open page as a PDF in Downloads; returns its path. */
  exportPdf: (title: string) => invoke<string>('export_pdf', { title }),
  /** Frees graphics memory right away (after closing something heavy to draw). */
  trimMemory: () => invoke<void>('trim_memory'),
  /**
   * Whether a web page may be shown in a canvas card (embed.rs): one request,
   * made only after the card is clicked, for a public https address.
   */
  embedCheck: (url: string) => invoke<{ verdict: 'allowed' | 'blocked' | 'unknown'; reason: string }>('embed_check', { url }),
  /** A video's still from YouTube or Vimeo (embed.rs allows only those addresses): its bytes. */
  thumbnailFetch: (url: string) => invoke<ArrayBuffer>('thumbnail_fetch', { url }),
  /** `accelerator` like "CmdOrCtrl+Shift+Space". */
  setCaptureShortcut: (enabled: boolean, accelerator: string) => invoke<void>('set_capture_shortcut', { enabled, accelerator }),

  listDatabases: () => invoke<DatabaseSchema[]>('list_databases'),
  /** The rows of these databases (all of them when left out). */
  listRows: (dbIds?: string[]) => invoke<DbRow[]>('list_rows', { dbIds }),
  /** A database's first rows in its own order (a first screen while the rest are read). */
  listRowsHead: (dbId: string, limit: number) => invoke<DbRow[]>('list_rows_head', { dbId, limit }),
  /** Live rows per database, without reading them. */
  rowCounts: () => invoke<Record<string, number>>('row_counts'),
  createDatabase: (
    parentId: string | null,
    title: string,
    icon: string,
    input: { description?: string; properties: Property[]; views: DbView[]; automations?: Automation[]; rows?: NewRow[] },
  ) => invoke<{ page: PageMeta; database: DatabaseSchema; rows: CreatedRow[] }>('create_database', { parentId, title, icon, input }),
  updateDatabase: (id: string, description: string) => invoke<void>('update_database', { id, description }),
  saveProperty: (dbId: string, property: Property) => invoke<void>('save_property', { dbId, property }),
  deleteProperty: (dbId: string, id: string) => invoke<void>('delete_property', { dbId, id }),
  saveView: (dbId: string, view: DbView) => invoke<void>('save_view', { dbId, view }),
  deleteView: (dbId: string, id: string) => invoke<void>('delete_view', { dbId, id }),
  saveAutomation: (dbId: string, automation: Automation) => invoke<void>('save_automation', { dbId, automation }),
  deleteAutomation: (dbId: string, id: string) => invoke<void>('delete_automation', { dbId, id }),
  createRows: (dbId: string, rows: NewRow[]) => invoke<CreatedRow[]>('create_rows', { dbId, rows }),
  /** Sets row values (null clears one) and order; returns the time edited. */
  updateRows: (changes: { id: string; cells?: Record<string, CellValue>; sortKey?: string }[]) =>
    invoke<number>('update_rows', { changes }),

  // ---- sync (docs/sync.md, "Inside the app"): only called once sync is on
  syncVaultCreate: (account: string) => invoke<{ recoveryKey: string; wrappedKey: string }>('sync_vault_create', { account }),
  syncVaultJoin: (account: string, recoveryKey: string, wrappedKey: string) => invoke<void>('sync_vault_join', { account, recoveryKey, wrappedKey }),
  syncVaultOpen: (account: string) => invoke<boolean>('sync_vault_open', { account }),
  syncVaultForget: (account: string) => invoke<void>('sync_vault_forget', { account }),
  syncVaultProof: () => invoke<string>('sync_vault_proof'),
  syncStatus: () => invoke<SyncStatus>('sync_status'),
  syncTurnOn: (account: string, joining: boolean, wrappedKey: string) => invoke<void>('sync_turn_on', { account, joining, wrappedKey }),
  syncMarkReady: () => invoke<void>('sync_mark_ready'),
  syncTurnOff: () => invoke<void>('sync_turn_off'),
  syncIngest: (items: IngestItem[], cursor: number) => invoke<{ skipped: number }>('sync_ingest', { items, cursor }),
  syncApply: () => invoke<{ entities: string[]; skipped: number }>('sync_apply'),
  syncSealRecords: (maxBytes: number) => invoke<OutRecord[]>('sync_seal_records', { maxBytes }),
  syncRecordsSent: (items: { entity: string; id: string; seq: number }[]) => invoke<void>('sync_records_sent', { items }),
  syncRecordsRebase: (items: { entity: string; id: string; seq: number }[]) => invoke<void>('sync_records_rebase', { items }),
  syncAudit: () => invoke<number>('sync_audit'),
  syncBackupDelete: () => invoke<void>('sync_backup_delete'),
  syncTextTodo: () => invoke<TextTodo>('sync_text_todo'),
  syncTextRead: (pageId: string) => invoke<TextRead>('sync_text_read', { pageId }),
  syncTextCommit: (commit: TextCommit) => invoke<boolean>('sync_text_commit', { ...commit }),
  syncSealText: (maxBytes: number) => invoke<OutText[]>('sync_seal_text', { maxBytes }),
  syncTextSent: (items: { ref: string | number; seq: number }[]) => invoke<void>('sync_text_sent', { items }),
  syncHasChanges: () => invoke<boolean>('sync_has_changes'),
  syncTextRefused: (pageId: string) => invoke<void>('sync_text_refused', { pageId }),
  syncFilesTodo: () => invoke<FilesTodo>('sync_files_todo'),
  syncFileNames: (stored: string, chunks: number) => invoke<string[]>('sync_file_names', { stored, chunks }),
  /** One sealed chunk of a file, as raw bytes. */
  syncFileSeal: (stored: string, index: number) => invoke<ArrayBuffer>('sync_file_seal', { stored, index }),
  /** Hands over a downloaded sealed chunk (raw body, details in headers); true once every chunk is in and the file is in place. */
  syncFileOpen: (sealed: Uint8Array, stored: string, index: number, chunks: number) =>
    invoke<boolean>('sync_file_open', sealed, { headers: { stored, index: String(index), chunks: String(chunks) } }),
  syncFileDone: (id: string, step: 'uploaded' | 'removed') => invoke<void>('sync_file_done', { id, step }),

  /** The assistant's past chats, newest first, without their bodies. */
  listChats: () => invoke<ChatMeta[]>('list_chats'),
  getChat: (id: string) => invoke<Chat | null>('get_chat', { id }),
  /** Adds or replaces a chat; `data` is JSON text the storage never reads (up to 4 MB). */
  saveChat: (id: string, title: string, data: string) => invoke<ChatMeta>('save_chat', { id, title, data }),
  deleteChat: (id: string) => invoke<void>('delete_chat', { id }),

  trashItem: (table: TrashTable, id: string) => invoke<number>('trash_item', { table, id }),
  restoreItem: (table: TrashTable, id: string) => invoke<void>('restore_item', { table, id }),
  deleteItem: (table: TrashTable, id: string) => invoke<void>('delete_item', { table, id }),
};

export function fileUrl(name: string): string {
  return convertFileSrc(name, 'tdfile');
}

/** The stored name a library file URL points to, or null for any other address. */
export function storedName(src: string): string | null {
  return /^(?:https?:\/\/tdfile\.localhost\/|tdfile:\/\/localhost\/)([A-Za-z0-9.]+)$/.exec(src)?.[1] ?? null;
}

/** Rewrites stored file URLs for the current platform's URL scheme. */
export function normalizeFileUrl(src: string): string {
  const name = storedName(src);
  return name ? fileUrl(name) : src;
}
