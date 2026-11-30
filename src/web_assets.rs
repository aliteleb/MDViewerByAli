//! The viewer page and everything served on the `mdviewer` custom protocol:
//! the inlined index page (with its Content-Security-Policy), bundled vendor
//! scripts, fonts, KaTeX assets, and images referenced by open documents.

use std::{
    borrow::Cow,
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
};

use http::{Request, Response, StatusCode};

use crate::{font_assets, katex_assets};

pub const START_URL: &str = "http://mdviewer.localhost/index.html";

const INDEX_HTML: &[u8] = include_bytes!("../assets/app/index.html");
pub(crate) const STYLES_CSS: &[u8] = include_bytes!("../assets/app/styles.css");
const APP_JS: &[u8] = include_bytes!("../assets/app/app.js");
const MERMAID_JS: &[u8] = include_bytes!("../assets/vendor/mermaid.min.js");
const HIGHLIGHT_JS: &[u8] = include_bytes!("../assets/vendor/highlight.min.js");

type Body = Cow<'static, [u8]>;

/// Directories whose images the page may load through `/local-file`.
pub type AllowedDirs = Arc<Mutex<HashSet<PathBuf>>>;

/// Answers one request on the custom protocol.
pub fn handle_request(request: &Request<Vec<u8>>, allowed_dirs: &AllowedDirs) -> Response<Body> {
    let uri = request.uri();
    let path = uri.path();
    match path {
        "/" | "/index.html" => static_response(inlined_index_html(), "text/html; charset=utf-8"),
        "/styles.css" => static_response(STYLES_CSS, "text/css; charset=utf-8"),
        "/app.js" => static_response(APP_JS, "application/javascript; charset=utf-8"),
        "/vendor/mermaid.min.js" => {
            static_cached_response(MERMAID_JS, "application/javascript; charset=utf-8")
        }
        "/vendor/highlight.min.js" => {
            static_cached_response(HIGHLIGHT_JS, "application/javascript; charset=utf-8")
        }
        "/local-file" => handle_local_file(uri.query(), allowed_dirs),
        _ => match katex_assets::lookup_katex_asset(path)
            .or_else(|| font_assets::lookup_font_asset(path))
        {
            Some((bytes, mime)) => static_cached_response(bytes, mime),
            None => error_response(StatusCode::NOT_FOUND, "Not found"),
        },
    }
}

/// Per-launch random nonce that authorizes the app's own inline script.
fn script_nonce() -> String {
    use std::hash::{BuildHasher, Hasher};
    let a = std::collections::hash_map::RandomState::new().build_hasher().finish();
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0),
    );
    h.write_u32(std::process::id());
    format!("{a:016x}{:016x}", h.finish())
}

/// Content-Security-Policy for the viewer page. Only the app's nonce-tagged
/// script and its bundled vendor scripts may run, so HTML inside a Markdown
/// document (inline handlers, `javascript:` URLs, injected scripts) cannot
/// reach the IPC bridge.
fn content_security_policy(nonce: &str) -> String {
    format!(
        "default-src 'self'; script-src 'self' 'nonce-{nonce}'; \
         style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https: http:; \
         font-src 'self' data:; connect-src 'self'; object-src 'none'; \
         frame-src 'none'; base-uri 'none'; form-action 'none'"
    )
}

/// index.html with styles.css and app.js inlined and the CSP added.
fn build_index_html(nonce: &str) -> String {
    let csp = content_security_policy(nonce);
    let html = String::from_utf8_lossy(INDEX_HTML);
    let css = String::from_utf8_lossy(STYLES_CSS);
    let js = String::from_utf8_lossy(APP_JS);
    html.replacen(
        r#"<meta charset="UTF-8" />"#,
        &format!(
            r#"<meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="{csp}" />"#
        ),
        1,
    )
    .replacen(
        r#"<link rel="stylesheet" href="/styles.css" />"#,
        &format!("<style>{css}</style>"),
        1,
    )
    .replacen(
        r#"<script src="/app.js"></script>"#,
        &format!(r#"<script nonce="{nonce}">{js}</script>"#),
        1,
    )
}

fn inlined_index_html() -> &'static [u8] {
    static INLINED: OnceLock<Vec<u8>> = OnceLock::new();
    INLINED
        .get_or_init(|| build_index_html(&script_nonce()).into_bytes())
        .as_slice()
}

pub fn url_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3])
                    && let Ok(val) = u8::from_str_radix(hex, 16)
                {
                    out.push(val);
                    i += 3;
                    continue;
                }
                out.push(b'%');
                i += 1;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

/// MIME type for a local image; `None` for anything that is not an image,
/// which `/local-file` refuses to serve.
fn image_mime_for_path(path: &Path) -> Option<&'static str> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        _ => return None,
    })
}

fn static_response(body: &'static [u8], content_type: &'static str) -> Response<Body> {
    Response::builder()
        .status(StatusCode::OK)
        .header("Content-Type", content_type)
        .header("Cache-Control", "no-store")
        .body(Cow::Borrowed(body))
        .unwrap()
}

fn static_cached_response(body: &'static [u8], content_type: &'static str) -> Response<Body> {
    Response::builder()
        .status(StatusCode::OK)
        .header("Content-Type", content_type)
        .header("Cache-Control", "public, max-age=31536000, immutable")
        .body(Cow::Borrowed(body))
        .unwrap()
}

fn error_response(status: StatusCode, msg: &'static str) -> Response<Body> {
    Response::builder()
        .status(status)
        .header("Content-Type", "text/plain; charset=utf-8")
        .body(Cow::Borrowed(msg.as_bytes()))
        .unwrap()
}

/// Reads the image a `/local-file?path=...` query points at, if it is an
/// image inside a folder of an open document. Shared by the protocol handler
/// and HTML export (which embeds these images).
pub fn read_local_image(
    query: &str,
    allowed_dirs: &AllowedDirs,
) -> Result<(Vec<u8>, &'static str), (StatusCode, &'static str)> {
    let path_str = query
        .split('&')
        .find_map(|pair| pair.strip_prefix("path="))
        .map(url_decode)
        .ok_or((StatusCode::BAD_REQUEST, "Missing path parameter"))?;

    let canonical =
        fs::canonicalize(&path_str).map_err(|_| (StatusCode::NOT_FOUND, "File not found"))?;

    let mime = image_mime_for_path(&canonical)
        .ok_or((StatusCode::FORBIDDEN, "Only image files can be loaded"))?;

    let allowed = allowed_dirs
        .lock()
        .map(|dirs| dirs.iter().any(|dir| canonical.starts_with(dir)))
        .unwrap_or(false);
    if !allowed {
        return Err((StatusCode::FORBIDDEN, "Path outside open document directory"));
    }

    let bytes = fs::read(&canonical).map_err(|_| (StatusCode::NOT_FOUND, "Unable to read file"))?;
    Ok((bytes, mime))
}

fn handle_local_file(query: Option<&str>, allowed_dirs: &AllowedDirs) -> Response<Body> {
    let Some(q) = query else {
        return error_response(StatusCode::BAD_REQUEST, "Missing path query");
    };
    match read_local_image(q, allowed_dirs) {
        Ok((bytes, mime)) => Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", mime)
            .body(Cow::Owned(bytes))
            .unwrap(),
        Err((status, msg)) => error_response(status, msg),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get(uri: &str, allowed: &AllowedDirs) -> Response<Body> {
        handle_request(&Request::builder().uri(uri).body(Vec::new()).unwrap(), allowed)
    }

    #[test]
    fn index_inlines_assets_and_tags_script_with_csp_nonce() {
        let html = build_index_html("abc123");
        assert!(html.contains("Content-Security-Policy"));
        assert!(html.contains("'nonce-abc123'"));
        assert!(html.contains(r#"<script nonce="abc123">"#));
        assert!(!html.contains(r#"<script src="/app.js"></script>"#));
        assert!(!html.contains(r#"href="/styles.css""#));
    }

    #[test]
    fn decodes_percent_and_plus_and_keeps_invalid_escapes() {
        assert_eq!(url_decode("C%3A%5Cdocs%5Ca+b.png"), r"C:\docs\a b.png");
        assert_eq!(url_decode("%D8%B9%D8%B1%D8%A8%D9%8A"), "عربي");
        assert_eq!(url_decode("100%zz"), "100%zz");
    }

    #[test]
    fn local_file_serves_only_images_inside_allowed_dirs() {
        let dir = std::env::temp_dir().join(format!("mdv-assets-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("pic.png"), b"png").unwrap();
        fs::write(dir.join("notes.md"), b"secret").unwrap();
        let encode = |name: &str| dir.join(name).to_string_lossy().replace('\\', "%5C");

        let allowed: AllowedDirs = Arc::new(Mutex::new(HashSet::new()));
        let png_uri = format!("http://mdviewer.localhost/local-file?path={}", encode("pic.png"));
        assert_eq!(get(&png_uri, &allowed).status(), StatusCode::FORBIDDEN);

        allowed.lock().unwrap().insert(fs::canonicalize(&dir).unwrap());
        let ok = get(&png_uri, &allowed);
        assert_eq!(ok.status(), StatusCode::OK);
        assert_eq!(ok.headers()["Content-Type"], "image/png");

        let md_uri = format!("http://mdviewer.localhost/local-file?path={}", encode("notes.md"));
        assert_eq!(get(&md_uri, &allowed).status(), StatusCode::FORBIDDEN);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn routes_bundled_assets_and_404s_unknown_paths() {
        let allowed: AllowedDirs = Arc::new(Mutex::new(HashSet::new()));
        assert_eq!(get("http://mdviewer.localhost/index.html", &allowed).status(), StatusCode::OK);
        assert_eq!(
            get("http://mdviewer.localhost/vendor/fonts/fonts.css", &allowed).status(),
            StatusCode::OK
        );
        assert_eq!(get("http://mdviewer.localhost/nope", &allowed).status(), StatusCode::NOT_FOUND);
    }
}
