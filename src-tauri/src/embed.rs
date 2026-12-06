//! Whether a web page may be shown inside a canvas card (docs/canvas.md, Web embeds).
//!
//! A card for a site that publishes its own embed form (YouTube, Google Docs…)
//! never asks. Any other site: once someone clicks its card, and only then, the
//! board asks here before it loads the page in a frame, so a site that refuses to
//! be framed shows a clean link card instead of the browser's error page.
//!
//! One GET to a public https address, with a short timeout, no cookies and no
//! referrer; the body is never read. The answer comes from two headers: the
//! Content-Security-Policy's `frame-ancestors` (which sites may frame the page)
//! and, when that is absent, X-Frame-Options (DENY or SAMEORIGIN refuse every
//! other site). The HTTP client is reqwest, already in the app for the updater.

use serde::Serialize;
use std::net::{IpAddr, SocketAddr, ToSocketAddrs};
use std::time::Duration;

#[derive(Serialize, Debug, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Verdict {
    /// Nothing in the headers refuses a frame.
    Allowed,
    /// The page says it may not be framed here.
    Blocked,
    /// No answer (offline, too slow, not a page): the card tries the frame anyway.
    Unknown,
}

#[derive(Serialize, Debug)]
pub struct EmbedCheck {
    pub verdict: Verdict,
    /// Which header said so, for the console; never shown as is.
    pub reason: String,
}

const TIMEOUT: Duration = Duration::from_secs(6);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(4);
const MAX_REDIRECTS: usize = 5;

/// Top-level names that only mean something on a local network (or never resolve).
const LOCAL_TLDS: &[&str] = &["localhost", "local", "internal", "intranet", "lan", "home", "corp", "arpa", "test", "invalid"];

/// A public DNS name: never an IP address, localhost or a local network name
/// (the same rule as providers.ts, so a frame can't reach the computer or its network).
fn public_host(host: &str) -> bool {
    let h = host.trim_end_matches('.').to_ascii_lowercase();
    if !h.contains('.') || h.starts_with('[') || h.chars().all(|c| c.is_ascii_digit() || c == '.') {
        return false;
    }
    if h == "localhost" || LOCAL_TLDS.iter().any(|t| h.ends_with(&format!(".{t}"))) {
        return false;
    }
    h.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        && h.split('.').all(|l| !l.is_empty() && !l.starts_with('-') && !l.ends_with('-'))
}

/// An address on the internet: not this computer, the local network, or a reserved range.
fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_documentation()
                || v4.is_multicast()
                || a == 0
                || (a == 100 && (64..128).contains(&b)) // shared address space (carrier NAT)
                || (a == 198 && (b == 18 || b == 19)) // benchmarking
                || a >= 240)
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return public_ip(IpAddr::V4(v4));
            }
            let first = v6.segments()[0];
            !(v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (first & 0xfe00) == 0xfc00 // unique local
                || (first & 0xffc0) == 0xfe80 // link local
                || (first == 0x2001 && v6.segments()[1] == 0x0db8)) // documentation
        }
    }
}

/// Looks names up as the system does, then keeps only public addresses, so a
/// public-looking name that points at this computer or its network is never asked.
struct PublicOnly;

impl reqwest::dns::Resolve for PublicOnly {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_string();
        Box::pin(async move {
            let found = tauri::async_runtime::spawn_blocking(move || (host.as_str(), 0).to_socket_addrs().map(|a| a.collect::<Vec<SocketAddr>>())).await??;
            let public: Vec<SocketAddr> = found.into_iter().filter(|a| public_ip(a.ip())).collect();
            if public.is_empty() {
                return Err("only private addresses".into());
            }
            Ok(Box::new(public.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

/// An address this may ask: https, a public host name, no user name, password or port.
fn usable(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.domain().is_some_and(public_host)
}

/// The page that would frame the card: the app's own address (scheme, host, port).
#[derive(Debug, Clone)]
pub struct Ancestor {
    scheme: String,
    host: String,
    port: Option<u16>,
}

impl Ancestor {
    fn of(url: &tauri::Url) -> Self {
        Ancestor { scheme: url.scheme().to_string(), host: url.host_str().unwrap_or("").to_ascii_lowercase(), port: url.port_or_known_default() }
    }
}

/// Whether one `frame-ancestors` source (CSP Level 3) lets the app frame the page.
fn source_allows(source: &str, a: &Ancestor) -> bool {
    let s = source.to_ascii_lowercase();
    let network = a.scheme == "http" || a.scheme == "https";
    if s == "*" {
        // Any network address, or one on the page's own scheme (https).
        return network;
    }
    if s.starts_with('\'') {
        // 'none', 'self' (the app is never the site's own origin), nonces and hashes.
        return false;
    }
    // A scheme alone: "https:", "http:" (which https also matches).
    if let Some(scheme) = s.strip_suffix(':').filter(|x| !x.contains('/') && !x.contains('.')) {
        return scheme == a.scheme || (scheme == "http" && a.scheme == "https");
    }
    // A host: [scheme://]host[:port][/path], the host maybe "*.example.com".
    let (scheme, rest) = match s.split_once("://") {
        Some((sc, r)) => (Some(sc), r),
        None => (None, s.as_str()),
    };
    match scheme {
        Some(sc) if !(sc == a.scheme || (sc == "http" && a.scheme == "https")) => return false,
        None if !network => return false,
        _ => {}
    }
    let hostport = rest.split('/').next().unwrap_or("");
    let (host, port) = match hostport.rsplit_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (hostport, None),
    };
    let host_ok = match host.strip_prefix("*.") {
        Some(suffix) => a.host.ends_with(&format!(".{suffix}")),
        None => host == a.host,
    };
    let port_ok = match port {
        None => a.port.is_none() || a.port == default_port(&a.scheme),
        Some("*") => true,
        Some(p) => p.parse::<u16>().ok() == a.port,
    };
    host_ok && port_ok
}

fn default_port(scheme: &str) -> Option<u16> {
    match scheme {
        "http" => Some(80),
        "https" => Some(443),
        _ => None,
    }
}

/// The verdict from a response's headers: `csp` holds every enforced
/// Content-Security-Policy header, `xfo` every X-Frame-Options header.
pub fn judge(csp: &[String], xfo: &[String], a: &Ancestor) -> EmbedCheck {
    // Each header can carry several policies (comma-separated); every one of them is enforced.
    let mut saw_ancestors = false;
    for policy in csp.iter().flat_map(|h| h.split(',')) {
        for directive in policy.split(';') {
            let mut words = directive.split_ascii_whitespace();
            if !words.next().is_some_and(|name| name.eq_ignore_ascii_case("frame-ancestors")) {
                continue;
            }
            saw_ancestors = true;
            let sources: Vec<&str> = words.collect();
            if !sources.iter().any(|s| source_allows(s, a)) {
                return EmbedCheck { verdict: Verdict::Blocked, reason: format!("frame-ancestors {}", sources.join(" ")) };
            }
            // A policy's first frame-ancestors counts; any repeat is ignored by browsers.
            break;
        }
    }
    // frame-ancestors, when present, replaces X-Frame-Options.
    if !saw_ancestors {
        for value in xfo.iter().flat_map(|h| h.split(',')) {
            let v = value.trim().to_ascii_lowercase();
            if v == "deny" || v == "sameorigin" {
                return EmbedCheck { verdict: Verdict::Blocked, reason: format!("x-frame-options {v}") };
            }
        }
    }
    EmbedCheck { verdict: Verdict::Allowed, reason: String::new() }
}

fn unknown(reason: impl Into<String>) -> EmbedCheck {
    EmbedCheck { verdict: Verdict::Unknown, reason: reason.into() }
}

/// An HTTP client for these checks: short timeouts, no cookies (reqwest keeps none
/// unless asked), public addresses only, and the given redirect rule.
fn client(redirect: reqwest::redirect::Policy) -> reqwest::Result<reqwest::Client> {
    // The updater sets up the same TLS provider; whichever asks first installs it.
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    reqwest::Client::builder()
        .timeout(TIMEOUT)
        .connect_timeout(CONNECT_TIMEOUT)
        .redirect(redirect)
        .dns_resolver(PublicOnly)
        .user_agent("Mozilla/5.0 (compatible; ThoughtDesk)")
        .build()
}

// ---------------------------------------------------------------- video stills

/// The largest still a card keeps (a 1280×720 JPEG is about 100 KB).
const THUMB_MAX: usize = 4 * 1024 * 1024;

/// The only addresses `thumbnail_fetch` asks (docs/canvas.md, Video stills).
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum ThumbSource {
    /// `https://i.ytimg.com/vi/<11-character id>/maxresdefault.jpg` or `hqdefault.jpg`.
    YouTube,
    /// `https://vimeo.com/api/oembed.json?url=https://vimeo.com/<id>[/<hash>][&width=<n>]`: where Vimeo keeps the still.
    VimeoOembed,
    /// `https://i.vimeocdn.com/video/<name>`: the still itself.
    VimeoImage,
}

fn youtube_id(id: &str) -> bool {
    id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// A Vimeo video's own page: `https://vimeo.com/<6–12 digits>`, with an unlisted video's hash after it.
fn vimeo_page(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("https://vimeo.com/") else { return false };
    let mut parts = rest.split('/');
    let id = parts.next().unwrap_or("");
    let hash = parts.next();
    parts.next().is_none()
        && (6..=12).contains(&id.len())
        && id.bytes().all(|b| b.is_ascii_digit())
        && hash.is_none_or(|h| (6..=20).contains(&h.len()) && h.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// Which of the allowed stills an address is, or None: nothing else is ever fetched.
fn thumb_source(url: &reqwest::Url) -> Option<ThumbSource> {
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() || url.port().is_some() || url.fragment().is_some() {
        return None;
    }
    let path = url.path();
    match url.host_str()? {
        "i.ytimg.com" => {
            let (id, file) = path.strip_prefix("/vi/")?.split_once('/')?;
            (url.query().is_none() && youtube_id(id) && (file == "maxresdefault.jpg" || file == "hqdefault.jpg")).then_some(ThumbSource::YouTube)
        }
        "vimeo.com" => {
            if path != "/api/oembed.json" {
                return None;
            }
            let mut page = None;
            for (key, value) in url.query_pairs() {
                match key.as_ref() {
                    "url" if page.is_none() => page = Some(value.into_owned()),
                    "width" if (1..=4).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_digit()) => {}
                    _ => return None,
                }
            }
            vimeo_page(&page?).then_some(ThumbSource::VimeoOembed)
        }
        "i.vimeocdn.com" => {
            let name = path.strip_prefix("/video/")?;
            let name = name.strip_suffix(".jpg").or_else(|| name.strip_suffix(".webp")).unwrap_or(name);
            (url.query().is_none()
                && (1..=200).contains(&name.len())
                && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'))
            .then_some(ThumbSource::VimeoImage)
        }
        _ => None,
    }
}

/// A video card's still (or Vimeo's note of where it is), as bytes for the card to keep
/// in the file library. Only the three kinds of address above; no cookies, no redirects,
/// a short timeout, at most 4 MB. Anything but a 200 of the right type is an error (the
/// card tries the next size, or keeps its drawn stand-in).
#[tauri::command]
pub async fn thumbnail_fetch(url: String) -> crate::db::Result<tauri::ipc::Response> {
    let target = reqwest::Url::parse(&url).map_err(|_| "not an address")?;
    let source = thumb_source(&target).ok_or("not a video still's address")?;
    let mut response = client(reqwest::redirect::Policy::none())?
        .get(target)
        .header("accept", if source == ThumbSource::VimeoOembed { "application/json" } else { "image/*" })
        .send()
        .await?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(format!("status {}", response.status().as_u16()).into());
    }
    let kind = response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase();
    let expected = match source {
        ThumbSource::VimeoOembed => kind.starts_with("application/json"),
        _ => ["image/jpeg", "image/webp", "image/png"].iter().any(|t| kind.starts_with(t)),
    };
    if !expected {
        return Err("not what was asked for".into());
    }
    if response.content_length().is_some_and(|n| n > THUMB_MAX as u64) {
        return Err("too large".into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if body.len() + chunk.len() > THUMB_MAX {
            return Err("too large".into());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(tauri::ipc::Response::new(body))
}

/// Asks a site whether its page may be shown in a canvas card. Called only after
/// a click, only for a public https address (anything else: Unknown, nothing sent).
#[tauri::command]
pub async fn embed_check(webview: tauri::WebviewWindow, url: String) -> crate::db::Result<EmbedCheck> {
    let Ok(target) = reqwest::Url::parse(&url) else { return Ok(unknown("not an address")) };
    if !usable(&target) {
        return Ok(unknown("not a public https address"));
    }
    let ancestor = Ancestor::of(&webview.url()?);
    // Redirects only to other public https addresses; anything else ends the check (Unknown).
    let client = client(reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= MAX_REDIRECTS || !usable(attempt.url()) {
            attempt.stop()
        } else {
            attempt.follow()
        }
    }))?;
    let response = match client
        .get(target)
        .header("accept", "text/html,application/xhtml+xml")
        // Some sites answer a frame's request differently from a page's: ask as a frame.
        .header("sec-fetch-dest", "iframe")
        .header("sec-fetch-mode", "navigate")
        .header("sec-fetch-site", "cross-site")
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => return Ok(unknown(if e.is_timeout() { "timed out" } else { "no answer" })),
    };
    if response.status().is_redirection() {
        return Ok(unknown("redirected somewhere a card won't go"));
    }
    let all = |name: &str| -> Vec<String> { response.headers().get_all(name).iter().filter_map(|v| v.to_str().ok().map(str::to_string)).collect() };
    let verdict = judge(&all("content-security-policy"), &all("x-frame-options"), &ancestor);
    // The body is never read: dropping the response closes it.
    drop(response);
    Ok(verdict)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn win() -> Ancestor {
        Ancestor::of(&tauri::Url::parse("http://tauri.localhost/").unwrap())
    }
    fn mac() -> Ancestor {
        Ancestor::of(&tauri::Url::parse("tauri://localhost").unwrap())
    }
    fn v(csp: &[&str], xfo: &[&str], a: &Ancestor) -> Verdict {
        let s = |l: &[&str]| l.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        judge(&s(csp), &s(xfo), a).verdict
    }

    #[test]
    fn x_frame_options() {
        assert_eq!(v(&[], &["DENY"], &win()), Verdict::Blocked);
        assert_eq!(v(&[], &["sameorigin"], &win()), Verdict::Blocked);
        assert_eq!(v(&[], &["ALLOWALL"], &win()), Verdict::Allowed);
        assert_eq!(v(&[], &["allow-from https://a.com"], &win()), Verdict::Allowed);
        assert_eq!(v(&[], &["SAMEORIGIN, DENY"], &win()), Verdict::Blocked);
        assert_eq!(v(&[], &[], &win()), Verdict::Allowed);
    }

    #[test]
    fn frame_ancestors() {
        assert_eq!(v(&["frame-ancestors 'none'"], &[], &win()), Verdict::Blocked);
        assert_eq!(v(&["default-src 'self'; frame-ancestors 'self' https://*.example.com"], &[], &win()), Verdict::Blocked);
        assert_eq!(v(&["frame-ancestors *"], &[], &win()), Verdict::Allowed);
        // "*" covers network schemes only: not the tauri:// page on macOS and Linux.
        assert_eq!(v(&["frame-ancestors *"], &[], &mac()), Verdict::Blocked);
        assert_eq!(v(&["frame-ancestors http:"], &[], &win()), Verdict::Allowed);
        assert_eq!(v(&["frame-ancestors https:"], &[], &win()), Verdict::Blocked);
        assert_eq!(v(&["frame-ancestors *.localhost"], &[], &win()), Verdict::Allowed);
        assert_eq!(v(&["script-src 'self'"], &[], &win()), Verdict::Allowed);
        // Present, it replaces X-Frame-Options.
        assert_eq!(v(&["frame-ancestors *"], &["DENY"], &win()), Verdict::Allowed);
        // Every policy counts.
        assert_eq!(v(&["frame-ancestors *", "frame-ancestors 'none'"], &[], &win()), Verdict::Blocked);
        assert_eq!(v(&["frame-ancestors *, frame-ancestors 'self'"], &[], &win()), Verdict::Blocked);
    }

    #[test]
    fn addresses() {
        let ok = |s: &str| usable(&reqwest::Url::parse(s).unwrap());
        assert!(ok("https://example.com/page"));
        assert!(!ok("http://example.com/"));
        assert!(!ok("https://localhost/"));
        assert!(!ok("https://app.localhost/"));
        assert!(!ok("https://printer.local/"));
        assert!(!ok("https://127.0.0.1/"));
        assert!(!ok("https://[::1]/"));
        assert!(!ok("https://10.0.0.1/"));
        assert!(!ok("https://user:pw@example.com/"));
        assert!(!ok("https://example.com:8443/"));
        assert!(!ok("https://intranet/"));
    }

    #[test]
    fn still_addresses() {
        let s = |u: &str| thumb_source(&reqwest::Url::parse(u).unwrap());
        assert_eq!(s("https://i.ytimg.com/vi/spUNpyF58BY/maxresdefault.jpg"), Some(ThumbSource::YouTube));
        assert_eq!(s("https://i.ytimg.com/vi/spUNpyF58BY/hqdefault.jpg"), Some(ThumbSource::YouTube));
        assert_eq!(s("https://vimeo.com/api/oembed.json?url=https%3A%2F%2Fvimeo.com%2F76979871&width=1280"), Some(ThumbSource::VimeoOembed));
        assert_eq!(s("https://vimeo.com/api/oembed.json?url=https://vimeo.com/76979871/a1b2c3d4e5"), Some(ThumbSource::VimeoOembed));
        assert_eq!(s("https://i.vimeocdn.com/video/452001751-8216e0571c25-d_1280"), Some(ThumbSource::VimeoImage));
        for no in [
            "http://i.ytimg.com/vi/spUNpyF58BY/hqdefault.jpg",
            "https://i.ytimg.com/vi/spUNpyF58B/hqdefault.jpg",
            "https://i.ytimg.com/vi/spUNpyF58BY!/hqdefault.jpg",
            "https://i.ytimg.com/vi/spUNpyF58BY/sddefault.jpg",
            "https://i.ytimg.com/vi/spUNpyF58BY/hqdefault.jpg?x=1",
            "https://i.ytimg.com:8443/vi/spUNpyF58BY/hqdefault.jpg",
            "https://user@i.ytimg.com/vi/spUNpyF58BY/hqdefault.jpg",
            "https://i.ytimg.com.evil.example/vi/spUNpyF58BY/hqdefault.jpg",
            "https://img.youtube.com/vi/spUNpyF58BY/hqdefault.jpg",
            "https://vimeo.com/api/oembed.json?url=https://evil.example/76979871",
            "https://vimeo.com/api/oembed.json?url=https://vimeo.com/76979871&callback=x",
            "https://vimeo.com/api/oembed.json?url=https://vimeo.com/76979871&url=https://vimeo.com/1234567",
            "https://vimeo.com/api/oembed.json",
            "https://vimeo.com/76979871",
            "https://i.vimeocdn.com/video/452001751-d_1280?region=us",
            "https://i.vimeocdn.com/video/../../etc",
            "https://i.vimeocdn.com/portrait/452001751",
            "https://example.com/vi/spUNpyF58BY/hqdefault.jpg",
        ] {
            assert_eq!(s(no), None, "{no}");
        }
    }

    #[test]
    fn resolved_addresses() {
        let p = |s: &str| public_ip(s.parse().unwrap());
        assert!(p("93.184.215.14"));
        assert!(p("2606:4700::6810:84e5"));
        for private in ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "198.18.0.1", "255.255.255.255", "240.0.0.1", "::1", "::", "fd00::1", "fe80::1", "::ffff:192.168.0.1", "2001:db8::1"] {
            assert!(!p(private), "{private}");
        }
    }
}
