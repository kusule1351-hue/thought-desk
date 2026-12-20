mod auth;
mod backups;
mod cards;
mod chats;
mod commands;
mod cowork;
mod databases;
mod db;
mod embed;
mod export;
mod import;
mod files;
mod library;
mod link;
mod location;
mod looks;
mod memory;
mod organize;
mod pdf;
mod plan;
mod planner;
mod reminders;
mod secrets;
mod sync;
#[cfg(test)]
mod stress;
#[cfg(test)]
mod testutil;

use std::path::PathBuf;
use tauri::Manager;
#[cfg(desktop)]
use tauri::Emitter;
#[cfg(desktop)]
use tauri_plugin_global_shortcut::ShortcutState;
#[cfg(desktop)]
use tauri_plugin_window_state::StateFlags;

/// THOUGHTDESK_DATA_DIR points the app at another notes folder (portable
/// installs, or a scratch copy for testing).
fn custom_data_dir() -> Option<PathBuf> {
    std::env::var_os("THOUGHTDESK_DATA_DIR")
        .filter(|d| !d.is_empty())
        .map(PathBuf::from)
}

/// Debug builds only: THOUGHTDESK_APP_DIR stands in for the app's own folders
/// (the install id, the sign-in and other secrets, the backup from before sync,
/// the WebView's profile), so two scratch copies can run on one computer as two
/// computers would, apart from each other and from the installed app. Release
/// builds never read it.
#[cfg(debug_assertions)]
pub(crate) fn test_app_dir() -> Option<PathBuf> {
    std::env::var_os("THOUGHTDESK_APP_DIR")
        .filter(|d| !d.is_empty())
        .map(PathBuf::from)
}

#[cfg(not(debug_assertions))]
pub(crate) fn test_app_dir() -> Option<PathBuf> {
    None
}

/// A name for this install that lives in the app's own folder, never the notes
/// folder (which may be copied or synced): made on first use.
fn install_id(dir: &std::path::Path) -> Option<String> {
    let file = dir.join("install-id");
    if let Ok(text) = std::fs::read_to_string(&file) {
        let id = text.trim().to_string();
        if uuid::Uuid::parse_str(&id).is_ok() {
            return Some(id);
        }
    }
    let id = uuid::Uuid::new_v4().to_string();
    std::fs::create_dir_all(dir).ok()?;
    std::fs::write(&file, &id).ok()?;
    Some(id)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Some(dir) = test_app_dir() {
        // Its own app folder with the installed app's notes would mix the two.
        if custom_data_dir().is_none() {
            eprintln!("THOUGHTDESK_APP_DIR is set without THOUGHTDESK_DATA_DIR: refusing to start.");
            std::process::exit(2);
        }
        // WebView2 reads this before the app's own choice of profile folder.
        if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none() {
            std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", dir.join("webview"));
        }
    }

    let mut builder = tauri::Builder::default();

    // A second launch focuses the running window instead of opening another
    // view onto the same database. A custom data folder is a separate
    // workspace, so it may run alongside.
    //
    // This is also where a thoughtdesk:// link arrives on Windows and Linux:
    // the system starts the app again with the link as its argument, and that
    // launch lands here. Any website can open such a link, so whatever it
    // says the window comes forward, and the only other thing a link can do
    // is open the sheet about Pro (link.rs matches it whole and ignores the rest).
    #[cfg(desktop)]
    if custom_data_dir().is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            link::heard(app, args);
        }));
    }

    // Remember size, position and maximized state. Visibility is left alone:
    // the frontend shows the window once it has painted, which avoids a white
    // flash on startup. Not for a scratch copy with its own app folder: the
    // plugin's file is in the installed app's.
    #[cfg(desktop)]
    if test_app_dir().is_none() {
        builder = builder.plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        );
    }

    // Linux: View Transitions only where WebKitGTK can draw them, since one it
    // can't closes the app (looks.rs, issue #77).
    #[cfg(target_os = "linux")]
    {
        builder = builder.plugin(looks::plugin());
    }

    builder = builder
        // The thoughtdesk:// scheme (tauri.conf.json), which the installers
        // register so the page after signing in can link back to the app
        // (auth.rs) and the website's "Get Pro" can open the sheet about Pro
        // (link.rs). On macOS the system brings the app forward by itself. The
        // interface has no permission to read a link: any website can open one,
        // so the only one acted on is matched whole in link.rs, and the
        // interface is told only "monthly" or "yearly" (auth.rs tests this).
        .plugin(tauri_plugin_deep_link::init())
        .manage(link::ProLink::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .manage(reminders::Reminders::default())
        .manage(export::Export::default())
        .manage(import::Import::default());

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build()).plugin(
            // Quick Capture from anywhere: bring the window up and ask the UI
            // to open the capture box. Registered on demand (Settings).
            tauri_plugin_global_shortcut::Builder::new()
                // Quick Capture is the only shortcut registered.
                .with_handler(|app, _shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.unminimize();
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                    let _ = app.emit("td-quick-capture", ());
                })
                .build(),
        );
    }

    builder
        .register_asynchronous_uri_scheme_protocol("tdfile", files::protocol)
        .setup(|app| {
            let default_dir = test_app_dir().map(Ok).unwrap_or_else(|| app.path().app_data_dir())?;
            let place = match custom_data_dir() {
                Some(dir) => location::Location { dir, default_dir, from_env: true, chosen: false, missing: None },
                None => location::resolve(&default_dir),
            };
            // Backups stay in the app's own folder, whatever folder the notes are in
            // (it may be on a cloud drive). THOUGHTDESK_DATA_DIR keeps everything
            // of a portable or scratch copy together, apart from the installed app's.
            let backups_dir = if place.from_env { &place.dir } else { &place.default_dir }.join(backups::FOLDER);
            // A restore asked for before this start, done before the database opens.
            let restored = backups::apply_pending(&backups_dir, &place.dir, db::now());
            let db = db::Db::open(&place.dir).map_err(|e| e.0)?;
            // This install's name in sync stamps; without one sync falls back to the notes folder's.
            let config_dir = test_app_dir().map(Ok).unwrap_or_else(|| app.path().app_config_dir());
            if let Some(id) = config_dir.ok().and_then(|dir| install_id(&dir)) {
                let _ = db.sync_set_install(&id);
            }
            app.manage(db);
            app.manage(place);
            app.manage(backups::Backups::new(backups_dir, restored));
            // The sign-in: in the app's own folder, never the notes folder.
            let local_dir = test_app_dir().map(Ok).unwrap_or_else(|| app.path().app_local_data_dir())?;
            app.manage(secrets::Secrets::new(local_dir.join("secrets")));
            app.manage(sync::vault::SyncVault::default());

            // A link that started the app, and the links heard while it runs (how they come on macOS).
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let started = app.deep_link().get_current().ok().flatten().unwrap_or_default();
                link::heard(app.handle(), started.iter().map(|u| u.as_str().to_string()));
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| link::heard(&handle, event.urls().iter().map(|u| u.as_str().to_string())));
            }

            reminders::start(app.handle().clone());
            backups::start(app.handle().clone());

            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(20));
                let db = handle.state::<db::Db>();
                // After a restore the database that was set aside still counts
                // on the files added since the backup: they stay until it's gone.
                if !backups::has_set_aside(&db.data_dir) {
                    files::collect_garbage(&db);
                }
            });
            Ok(())
        })
        .on_window_event(memory::on_window_event)
        .invoke_handler(tauri::generate_handler![
            link::take_pro_link,
            commands::list_pages,
            commands::get_page,
            commands::create_page,
            commands::update_page,
            commands::move_page,
            commands::duplicate_page,
            commands::trash_page,
            commands::restore_page,
            commands::delete_page,
            commands::empty_trash,
            commands::search,
            commands::save_file,
            commands::list_files,
            commands::update_file,
            commands::file_usage,
            commands::open_file,
            commands::reveal_file,
            commands::export_file,
            commands::list_courses,
            commands::create_course,
            commands::reorder_courses,
            commands::update_course,
            commands::delete_course,
            commands::list_assignments,
            commands::create_assignment,
            commands::update_assignment,
            commands::list_events,
            commands::create_event,
            commands::update_event,
            commands::plan_load,
            commands::plan_save,
            commands::list_tags,
            commands::set_item_tags,
            commands::set_tag_color,
            commands::rename_tag,
            commands::backlinks,
            commands::list_todos,
            commands::set_todo,
            commands::set_capture_shortcut,
            commands::list_occurrence_pages,
            commands::set_occurrence_page,
            commands::set_reminders,
            commands::export_document,
            commands::export_pdf,
            commands::trim_memory,
            embed::embed_check,
            embed::thumbnail_fetch,
            commands::list_cards,
            commands::list_decks,
            commands::card_schedule,
            commands::save_review,
            commands::forget_review,
            commands::reset_reviews,
            commands::list_databases,
            commands::list_rows,
            commands::row_counts,
            commands::list_rows_head,
            commands::create_database,
            commands::update_database,
            commands::save_property,
            commands::delete_property,
            commands::save_view,
            commands::delete_view,
            commands::save_automation,
            commands::delete_automation,
            commands::create_rows,
            commands::update_rows,
            commands::trash_item,
            commands::restore_item,
            commands::delete_item,
            commands::export_markdown,
            commands::page_contents,
            commands::set_page_shared,
            commands::get_page_yjs,
            commands::save_page_yjs,
            commands::list_chats,
            commands::get_chat,
            commands::save_chat,
            commands::delete_chat,
            commands::export_begin,
            commands::export_write,
            commands::export_reveal,
            commands::import_begin,
            commands::import_begin_zip,
            commands::import_end,
            commands::import_read,
            commands::import_attach,
            commands::data_info,
            commands::auth_listen,
            commands::secret_get,
            commands::secret_set,
            commands::secret_remove,
            commands::notify,
            commands::data_folder_check,
            commands::data_folder_move,
            commands::data_folder_reset,
            commands::backup_status,
            commands::backup_reveal,
            commands::backup_restore,
            commands::sync_vault_create,
            commands::sync_vault_join,
            commands::sync_vault_open,
            commands::sync_vault_forget,
            commands::sync_vault_proof,
            commands::sync_status,
            commands::sync_turn_on,
            commands::sync_mark_ready,
            commands::sync_turn_off,
            commands::sync_ingest,
            commands::sync_apply,
            commands::sync_seal_records,
            commands::sync_records_sent,
            commands::sync_text_todo,
            commands::sync_text_read,
            commands::sync_text_commit,
            commands::sync_seal_text,
            commands::sync_text_sent,
            commands::sync_text_refused,
            commands::sync_has_changes,
            commands::sync_audit,
            commands::sync_backup_delete,
            commands::sync_records_rebase,
            commands::sync_files_todo,
            commands::sync_file_names,
            commands::sync_file_seal,
            commands::sync_file_open,
            commands::sync_file_done,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Thought Desk");
}
