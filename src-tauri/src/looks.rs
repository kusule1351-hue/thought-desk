//! View Transitions on Linux, which can close the whole app (issue #77).
//!
//! WebKitGTK draws a page through an "accelerated backing store" when it can:
//! GL through GDK, and its DMA-BUF renderer. Where it can't (GDK gets no GL
//! context, WEBKIT_DISABLE_DMABUF_RENDERER or WEBKIT_DISABLE_COMPOSITING_MODE
//! is set, or a distribution's patch turns the renderer off on NVIDIA's own
//! driver) it makes none and draws pages without compositing. A View
//! Transition forces compositing anyway, and WebKitGTK then uses the backing
//! store that isn't there (WebKit bugs 321683 and 324730): a segfault in the
//! app's own process, so the window just vanishes.
//!
//! So on Linux this decides once, before the window's page loads, whether
//! View Transitions are safe, by the tests WebKit itself makes. When they
//! aren't, a script that runs before any of the interface's takes
//! `startViewTransition` away, the engine's own switch for them is turned off
//! where WebKit has one, and the interface changes its look with a plain
//! animation instead (look-transition.ts). Either way the script tells the
//! page it runs on WebKitGTK, so a look change that still closes the app is
//! remembered and not tried again (look-guard.ts).
//!
//! macOS and Windows never load any of this.

/// Why View Transitions aren't safe, judged from the environment alone: the
/// switches WebKitGTK reads, read the way it reads them. `var` looks one up.
#[cfg(any(target_os = "linux", test))]
fn unsafe_by_env(var: impl Fn(&str) -> Option<String>) -> Option<String> {
    // WebKit takes any value but "0" as set, even an empty one.
    for name in ["WEBKIT_DISABLE_DMABUF_RENDERER", "WEBKIT_DISABLE_COMPOSITING_MODE"] {
        if var(name).is_some_and(|v| v != "0") {
            return Some(format!("{name} is set"));
        }
    }
    // GDK's debug flags, which it reads without regard to case.
    if var("GDK_GL").is_some_and(|v| v.to_ascii_lowercase().contains("disable")) {
        return Some("GDK_GL turns GL off".into());
    }
    None
}

/// Whether a WebKit feature's name is View Transitions' (same-document or
/// cross-document; with or without the "Enabled" its preference keys carry).
#[cfg(any(target_os = "linux", test))]
fn is_view_transitions(feature: &str) -> bool {
    feature.strip_suffix("Enabled").unwrap_or(feature).ends_with("ViewTransitions")
}

/// The script that runs in each page before the interface's own: it tells the
/// page it runs on WebKitGTK, and whether it has View Transitions (`why` they
/// are off, if they are), and when they're off it takes them away.
#[cfg(any(target_os = "linux", test))]
fn script(why: Option<&str>) -> String {
    let looks = serde_json::json!({ "viewTransitions": why.is_none(), "why": why });
    let mut script = format!("window.__TD_LINUX_LOOKS__ = Object.freeze({looks});");
    if why.is_some() {
        script.push_str("delete Document.prototype.startViewTransition; delete Element.prototype.startViewTransition;");
    }
    script
}

#[cfg(target_os = "linux")]
pub use linux::plugin;

#[cfg(target_os = "linux")]
mod linux {
    use std::ffi::{c_char, c_int, c_void, CStr};
    use std::sync::OnceLock;
    use tauri::plugin::Plugin;
    use tauri::{Runtime, Webview};

    /// The plugin that carries the decision into every page.
    pub fn plugin() -> Looks {
        Looks
    }

    pub struct Looks;

    impl<R: Runtime> Plugin<R> for Looks {
        fn name(&self) -> &'static str {
            "looks"
        }

        // Asked as a web view is made: on the main thread, with GTK running.
        fn initialization_script(&self) -> Option<String> {
            Some(super::script(verdict().as_deref()))
        }

        fn webview_created(&mut self, webview: Webview<R>) {
            if verdict().is_some() {
                let _ = webview.with_webview(|wv| {
                    use glib::object::ObjectType;
                    let view = wv.inner();
                    // SAFETY: a live WebKitWebView, on the main thread (with_webview runs there).
                    unsafe { turn_off_in_engine(view.as_ptr().cast()) };
                });
            }
        }
    }

    /// Why View Transitions are off here, or None when they're safe: decided
    /// the first time it's asked (the main window being made), and logged.
    fn verdict() -> &'static Option<String> {
        static VERDICT: OnceLock<Option<String>> = OnceLock::new();
        VERDICT.get_or_init(|| {
            let why = decide();
            match &why {
                Some(why) => eprintln!("Looks: View Transitions are off ({why}); look changes use the plain animation"),
                None => eprintln!("Looks: View Transitions are on"),
            }
            why
        })
    }

    fn decide() -> Option<String> {
        super::unsafe_by_env(|name: &str| std::env::var_os(name).map(|v| v.to_string_lossy().into_owned()))
            // NVIDIA's own driver: Debian's and Ubuntu's WebKitGTK (and the
            // AppImage's, built on Ubuntu) turn their DMA-BUF renderer off there.
            .or_else(|| std::path::Path::new("/proc/driver/nvidia/version").exists().then(|| "NVIDIA's driver is loaded".into()))
            // SAFETY: called on the main thread while a web view is being made, so GTK is running.
            .or_else(|| unsafe { no_gl() })
    }

    #[repr(C)]
    struct GError {
        _domain: u32,
        _code: c_int,
        message: *mut c_char,
    }

    // GTK 3, GDK and GObject, which the app already links (through wry).
    extern "C" {
        fn gdk_display_get_default() -> *mut c_void;
        fn gtk_window_new(kind: c_int) -> *mut c_void;
        fn gtk_widget_realize(widget: *mut c_void);
        fn gtk_widget_get_window(widget: *mut c_void) -> *mut c_void;
        fn gtk_widget_destroy(widget: *mut c_void);
        fn gdk_window_create_gl_context(window: *mut c_void, error: *mut *mut GError) -> *mut c_void;
        fn g_object_unref(object: *mut c_void);
        fn g_error_free(error: *mut GError);
    }

    const GTK_WINDOW_POPUP: c_int = 1;

    /// Why GDK can't make a GL context, if it can't. The test WebKitGTK makes
    /// before it draws with the GPU (gtkCanUseHardwareAcceleration, GTK 3): a
    /// popup window, realized but never shown, asked for a context.
    ///
    /// # Safety
    /// On the main thread, with GTK initialized.
    unsafe fn no_gl() -> Option<String> {
        if gdk_display_get_default().is_null() {
            return Some("GTK has no display to ask for GL".into());
        }
        let window = gtk_window_new(GTK_WINDOW_POPUP);
        gtk_widget_realize(window);
        let surface = gtk_widget_get_window(window);
        let mut error: *mut GError = std::ptr::null_mut();
        let context = if surface.is_null() { std::ptr::null_mut() } else { gdk_window_create_gl_context(surface, &mut error) };
        let why = if context.is_null() {
            let detail = if error.is_null() || (*error).message.is_null() {
                "no reason given".into()
            } else {
                CStr::from_ptr((*error).message).to_string_lossy().into_owned()
            };
            Some(format!("GDK can't make a GL context: {detail}"))
        } else {
            g_object_unref(context);
            None
        };
        if !error.is_null() {
            g_error_free(error);
        }
        gtk_widget_destroy(window);
        why
    }

    extern "C" {
        fn webkit_web_view_get_settings(view: *mut c_void) -> *mut c_void;
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    }

    /// A WebKitGTK function that older versions lack (the feature list came in
    /// 2.42), looked up as the app runs so that it still starts on those.
    ///
    /// # Safety
    /// `T` must be the function's own type.
    unsafe fn find<T: Copy>(name: &CStr) -> Option<T> {
        // A null handle is RTLD_DEFAULT: every library the app has loaded.
        let found = dlsym(std::ptr::null_mut(), name.as_ptr());
        if found.is_null() {
            None
        } else {
            Some(std::mem::transmute_copy::<*mut c_void, T>(&found))
        }
    }

    /// Turns View Transitions off in a web view's own settings, where the
    /// engine has a switch for them; the script above covers it where not.
    ///
    /// # Safety
    /// `view` is a live WebKitWebView, and this runs on the main thread.
    unsafe fn turn_off_in_engine(view: *mut c_void) {
        type AllFeatures = unsafe extern "C" fn() -> *mut c_void;
        type Length = unsafe extern "C" fn(*mut c_void) -> usize;
        type Nth = unsafe extern "C" fn(*mut c_void, usize) -> *mut c_void;
        type Identifier = unsafe extern "C" fn(*mut c_void) -> *const c_char;
        type SetEnabled = unsafe extern "C" fn(*mut c_void, *mut c_void, c_int);
        type Unref = unsafe extern "C" fn(*mut c_void);
        let (Some(all), Some(length), Some(nth), Some(identifier), Some(set_enabled), Some(unref)) = (
            find::<AllFeatures>(c"webkit_settings_get_all_features"),
            find::<Length>(c"webkit_feature_list_get_length"),
            find::<Nth>(c"webkit_feature_list_get"),
            find::<Identifier>(c"webkit_feature_get_identifier"),
            find::<SetEnabled>(c"webkit_settings_set_feature_enabled"),
            find::<Unref>(c"webkit_feature_list_unref"),
        ) else {
            return;
        };
        let settings = webkit_web_view_get_settings(view);
        let features = all();
        if settings.is_null() || features.is_null() {
            return;
        }
        for i in 0..length(features) {
            let feature = nth(features, i);
            if feature.is_null() {
                continue;
            }
            let name = identifier(feature);
            if !name.is_null() && super::is_view_transitions(&CStr::from_ptr(name).to_string_lossy()) {
                set_enabled(settings, feature, 0);
            }
        }
        unref(features);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let pairs: Vec<(String, String)> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        move |name: &str| pairs.iter().find(|(k, _)| k == name).map(|(_, v)| v.clone())
    }

    #[test]
    fn a_plain_environment_leaves_view_transitions_to_the_gl_test() {
        assert_eq!(unsafe_by_env(env(&[])), None);
        // The shared-memory renderer is fine on its own (the GL test still decides).
        assert_eq!(unsafe_by_env(env(&[("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1"), ("GDK_GL", "gles")])), None);
    }

    #[test]
    fn webkit_switches_count_for_any_value_but_zero() {
        for name in ["WEBKIT_DISABLE_DMABUF_RENDERER", "WEBKIT_DISABLE_COMPOSITING_MODE"] {
            for value in ["1", "true", "yes", ""] {
                let why = unsafe_by_env(env(&[(name, value)]));
                assert_eq!(why, Some(format!("{name} is set")), "{name}={value:?}");
            }
            assert_eq!(unsafe_by_env(env(&[(name, "0")])), None, "{name}=0");
        }
    }

    #[test]
    fn gdk_gl_disable_counts_in_any_case_among_other_flags() {
        for value in ["disable", "DISABLE", "gles,disable", "always:disable"] {
            assert!(unsafe_by_env(env(&[("GDK_GL", value)])).is_some(), "GDK_GL={value:?}");
        }
        assert_eq!(unsafe_by_env(env(&[("GDK_GL", "always")])), None);
    }

    #[test]
    fn view_transition_features_are_told_apart() {
        for name in ["ViewTransitions", "ViewTransitionsEnabled", "CrossDocumentViewTransitions", "CrossDocumentViewTransitionsEnabled"] {
            assert!(is_view_transitions(name), "{name}");
        }
        for name in ["ViewTransitionTypes", "ViewTransitionClasses", "WebGPU", "Enabled", ""] {
            assert!(!is_view_transitions(name), "{name}");
        }
    }

    #[test]
    fn the_script_takes_view_transitions_away_only_when_they_are_off() {
        let on = script(None);
        assert!(on.contains(r#""viewTransitions":true"#), "{on}");
        assert!(!on.contains("delete"), "{on}");

        let off = script(Some(r#"GDK can't make a GL context: "no" </script>"#));
        assert!(off.contains(r#""viewTransitions":false"#), "{off}");
        assert!(off.contains("delete Document.prototype.startViewTransition;"), "{off}");
        // The reason is a JSON string: quotes in it can't end it early.
        assert!(off.contains(r#"\"no\""#), "{off}");
    }
}
