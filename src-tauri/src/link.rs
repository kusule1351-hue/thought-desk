//! The thoughtdesk:// link. The installers register the scheme (tauri.conf.json) so a page can hand
//! someone back to the app: the page after signing in (auth.rs) and the website's "Get Pro" button.
//!
//! Any website can open such a link, so it can't be trusted to say anything. Every link brings the window
//! forward (main.rs), and one link does one thing more: `thoughtdesk://pro`, with `?cadence=monthly` or
//! `?cadence=yearly` at most, opens the sheet about Pro. That sheet only tells what Pro is and asks the
//! person to tick a box and press a button before anything is paid, so the worst a stranger's page can
//! do with it is show it. The link is matched whole against those three spellings; anything else, and any
//! other part, is ignored. The interface never sees the link: it is told only "monthly" or "yearly"
//! (`take_pro_link`), and has no permission to read links itself (auth.rs tests that).

use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

/// Monthly or yearly: the only thing a link may choose.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cadence {
    Monthly,
    Yearly,
}

impl Cadence {
    pub fn name(self) -> &'static str {
        match self {
            Cadence::Monthly => "monthly",
            Cadence::Yearly => "yearly",
        }
    }
}

/// The longest link looked at. The three that mean something are much shorter.
const LONGEST: usize = 64;

/// The sheet about Pro, if the link is exactly one of the three that open it.
pub fn pro_link(link: &str) -> Option<Cadence> {
    if link.len() > LONGEST {
        return None;
    }
    // Browsers and systems may change the case of the scheme and the host, and add a slash after the host.
    let lower = link.to_ascii_lowercase();
    let rest = lower.strip_prefix("thoughtdesk://pro")?;
    let rest = rest.strip_prefix('/').unwrap_or(rest);
    match rest {
        "" | "?cadence=monthly" => Some(Cadence::Monthly),
        "?cadence=yearly" => Some(Cadence::Yearly),
        _ => None,
    }
}

/// A link that asked for the sheet about Pro, until the interface takes it (it may not be running yet).
#[derive(Default)]
pub struct ProLink(Mutex<Option<Cadence>>);

/// Looks for a link that opens the sheet about Pro among what the system handed over (the arguments of
/// a second launch, or the links the plugin heard), keeps it and tells the interface. Anything else is ignored.
pub fn heard<R: Runtime>(app: &AppHandle<R>, given: impl IntoIterator<Item = String>) {
    let Some(cadence) = given.into_iter().find_map(|text| pro_link(&text)) else {
        return;
    };
    if let Some(kept) = app.try_state::<ProLink>() {
        *kept.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(cadence);
    }
    let _ = app.emit("td-open-pro", ());
}

/// The sheet about Pro was asked for by a link: monthly or yearly, once.
#[tauri::command]
pub fn take_pro_link(kept: State<'_, ProLink>) -> Option<&'static str> {
    kept.0.lock().unwrap_or_else(|e| e.into_inner()).take().map(Cadence::name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_the_pro_sheet_for_the_three_links_only() {
        assert_eq!(pro_link("thoughtdesk://pro"), Some(Cadence::Monthly));
        assert_eq!(pro_link("thoughtdesk://pro/"), Some(Cadence::Monthly));
        assert_eq!(pro_link("thoughtdesk://pro?cadence=monthly"), Some(Cadence::Monthly));
        assert_eq!(pro_link("thoughtdesk://pro/?cadence=yearly"), Some(Cadence::Yearly));
        assert_eq!(pro_link("ThoughtDesk://PRO?cadence=Yearly"), Some(Cadence::Yearly));
        for other in [
            "",
            "thoughtdesk://open",
            "thoughtdesk://pro?cadence=weekly",
            "thoughtdesk://pro?cadence=yearly&x=1",
            "thoughtdesk://pro?x=1&cadence=yearly",
            "thoughtdesk://pro?cadence=yearly#x",
            "thoughtdesk://profile",
            "thoughtdesk://pro/checkout",
            "thoughtdesk://pro@evil.example",
            "https://thoughtdesk.org/pro",
            "xthoughtdesk://pro",
            " thoughtdesk://pro",
            "C:\\Program Files\\Thought Desk\\thought-desk.exe",
            "--flag",
        ] {
            assert_eq!(pro_link(other), None, "{other:?}");
        }
        assert_eq!(pro_link(&format!("thoughtdesk://pro?cadence=yearly{}", " ".repeat(100))), None);
    }

    #[test]
    fn says_only_monthly_or_yearly() {
        assert_eq!(Cadence::Monthly.name(), "monthly");
        assert_eq!(Cadence::Yearly.name(), "yearly");
    }
}
