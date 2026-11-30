//! Standalone HTML export: one `.html` file that looks like the viewer and
//! works anywhere, offline, without JavaScript. The page sends its already
//! rendered document (math, diagrams and code highlighting done); this module
//! wraps it with the app styles and embeds everything it needs — KaTeX and
//! reader fonts, and images from the document's folder — as data URIs.

use serde::Deserialize;

use crate::{
    font_assets, katex_assets,
    markdown::html_escape,
    web_assets::{self, AllowedDirs},
};

const LOCAL_IMAGE_PREFIX: &str = "http://mdviewer.localhost/local-file?";

#[derive(Debug, Clone, Deserialize)]
pub struct HtmlExport {
    pub title: String,
    /// Rendered (and sanitized) contents of the reader.
    pub body_html: String,
    /// Classes of the reader element (e.g. `mdv-body wide`).
    #[serde(default)]
    pub body_class: String,
    pub dark: bool,
    /// CSS font stack chosen in the typography menu.
    #[serde(default)]
    pub font_css: String,
    #[serde(default)]
    pub line_height: String,
}

pub fn base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        out.push(TABLE[(n >> 18) as usize & 63] as char);
        out.push(TABLE[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { TABLE[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[n as usize & 63] as char } else { '=' });
    }
    out
}

fn data_uri(bytes: &[u8], mime: &str) -> String {
    format!("data:{mime};base64,{}", base64(bytes))
}

/// Finds a bundled asset by its served path: (bytes, MIME type).
type AssetLookup = fn(&str) -> Option<(&'static [u8], &'static str)>;

/// Replaces every `url(<prefix>NAME)` in `css` with an embedded data URI,
/// using `lookup` on `<asset_dir>NAME`. Unknown files are left as they are.
fn embed_css_urls(css: &str, prefix: &str, asset_dir: &str, lookup: AssetLookup) -> String {
    let needle = format!("url({prefix}");
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(pos) = rest.find(&needle) {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + needle.len()..];
        let Some(end) = after.find(')') else {
            rest = &rest[pos..];
            break;
        };
        let name = &after[..end];
        match lookup(&format!("{asset_dir}{name}")) {
            Some((bytes, mime)) => out.push_str(&format!("url({})", data_uri(bytes, mime))),
            None => out.push_str(&format!("url({prefix}{name})")),
        }
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    out
}

fn katex_css() -> String {
    let Some((css, _)) = katex_assets::lookup_katex_asset("/vendor/katex/katex.min.css") else {
        return String::new();
    };
    embed_css_urls(
        &String::from_utf8_lossy(css),
        "fonts/",
        "/vendor/katex/fonts/",
        katex_assets::lookup_katex_asset,
    )
}

/// `@font-face` rules of the bundled fonts named in `font_css`, embedded.
fn reader_fonts_css(font_css: &str) -> String {
    let Some((css, _)) = font_assets::lookup_font_asset("/vendor/fonts/fonts.css") else {
        return String::new();
    };
    let css = String::from_utf8_lossy(css);
    let mut out = String::new();
    for block in css.split("@font-face").skip(1) {
        let family = block
            .split("font-family:")
            .nth(1)
            .and_then(|s| s.split(';').next())
            .map(|s| s.trim().trim_matches(['\'', '"']).to_string())
            .unwrap_or_default();
        if !family.is_empty() && font_css.contains(&family) {
            let rule = format!("@font-face{block}");
            out.push_str(&embed_css_urls(
                &rule,
                "/vendor/fonts/",
                "/vendor/fonts/",
                font_assets::lookup_font_asset,
            ));
        }
    }
    out
}

/// Swaps `/local-file` image URLs for data URIs so the file is self-contained.
fn embed_local_images(html: &str, allowed_dirs: &AllowedDirs) -> String {
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(pos) = rest.find(LOCAL_IMAGE_PREFIX) {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + LOCAL_IMAGE_PREFIX.len()..];
        let end = after.find(['"', '\'', ')', ' ']).unwrap_or(after.len());
        let raw = &after[..end];
        let (query, fragment) = raw.split_once('#').unwrap_or((raw, ""));
        match web_assets::read_local_image(&query.replace("&amp;", "&"), allowed_dirs) {
            Ok((bytes, mime)) => {
                out.push_str(&data_uri(&bytes, mime));
                if !fragment.is_empty() {
                    out.push('#');
                    out.push_str(fragment);
                }
            }
            Err(_) => {
                out.push_str(LOCAL_IMAGE_PREFIX);
                out.push_str(raw);
            }
        }
        rest = &after[end..];
    }
    out.push_str(rest);
    out
}

/// Keeps only characters that are harmless inside a CSS value / attribute.
fn css_safe(value: &str, extra: &[char]) -> String {
    value
        .chars()
        .filter(|c| c.is_alphanumeric() || " ,-_.".contains(*c) || extra.contains(c))
        .collect()
}

/// Neutralizes script tags as a last line of defense (the page already
/// sanitizes the document; this keeps the exported file inert regardless).
fn strip_scripts(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len());
    let mut last = 0;
    let mut search = 0;
    while let Some(rel) = lower[search..].find("<script") {
        let at = search + rel;
        out.push_str(&html[last..at]);
        out.push_str("&lt;script");
        last = at + "<script".len();
        search = last;
    }
    out.push_str(&html[last..]);
    out
}

pub fn build_html(export: &HtmlExport, allowed_dirs: &AllowedDirs) -> String {
    let body = embed_local_images(&strip_scripts(&export.body_html), allowed_dirs);
    let theme = if export.dark { "dark" } else { "light" };
    let font_css = css_safe(&export.font_css, &['"', '\'']);
    let line_height = css_safe(&export.line_height, &[]);
    let body_class = css_safe(&export.body_class, &[]);
    let katex = if body.contains("katex") { katex_css() } else { String::new() };
    let fonts = reader_fonts_css(&font_css);
    let app_css = String::from_utf8_lossy(web_assets::STYLES_CSS);

    let mut vars = String::new();
    if !font_css.is_empty() {
        vars.push_str(&format!("--doc-font-family: {font_css};"));
    }
    if !line_height.is_empty() {
        vars.push_str(&format!("--doc-line-height: {line_height};"));
    }

    format!(
        r#"<!DOCTYPE html>
<html lang="en" data-theme="{theme}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="generator" content="MDViewerByAli" />
<title>{title}</title>
<style>{katex}</style>
<style>{fonts}</style>
<style>{app_css}</style>
<style>
  :root {{ {vars} }}
  html, body {{ height: auto; overflow: auto; }}
  body {{ padding: 0 28px 72px; }}
  #markdown-body {{ padding-top: 40px; }}
  .copy-btn {{ display: none !important; }}
</style>
</head>
<body>
<article id="markdown-body" class="{body_class}" dir="auto">
{body}
</article>
</body>
</html>
"#,
        title = html_escape(&export.title),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        collections::HashSet,
        sync::{Arc, Mutex},
    };

    fn export(body: &str) -> HtmlExport {
        HtmlExport {
            title: "My <Doc>".into(),
            body_html: body.into(),
            body_class: "mdv-body wide".into(),
            dark: true,
            font_css: r#""IBM Plex Sans Arabic", system-ui, sans-serif"#.into(),
            line_height: "1.72".into(),
        }
    }

    fn no_dirs() -> AllowedDirs {
        Arc::new(Mutex::new(HashSet::new()))
    }

    #[test]
    fn base64_matches_known_vectors() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn wraps_document_with_theme_title_and_embedded_fonts() {
        let html = build_html(&export("<h1>Hi</h1>"), &no_dirs());
        assert!(html.contains(r#"<html lang="en" data-theme="dark">"#));
        assert!(html.contains("<title>My &lt;Doc&gt;</title>"));
        assert!(html.contains(r#"<article id="markdown-body" class="mdv-body wide" dir="auto">"#));
        assert!(html.contains("--doc-line-height: 1.72;"));
        // The chosen bundled font is embedded; others are not.
        assert!(html.contains("font-family: 'IBM Plex Sans Arabic'"));
        assert!(html.contains("data:font/woff2;base64,"));
        assert!(!html.contains("font-family: 'Amiri'"));
        assert!(!html.contains("url(/vendor/"));
        // No math in the body → no KaTeX payload.
        assert!(!html.contains("KaTeX_Main"));
    }

    #[test]
    fn embeds_katex_only_when_math_is_present() {
        let html = build_html(&export(r#"<span class="katex">x</span>"#), &no_dirs());
        assert!(html.contains("KaTeX_Main"));
        assert!(!html.contains("url(fonts/KaTeX_Main-Regular.woff2)"));
    }

    #[test]
    fn neutralizes_scripts_and_unsafe_style_values() {
        let mut e = export("<p>a</p><SCRIPT>alert(1)</SCRIPT>");
        e.font_css = "x;}</style><script>alert(2)</script>".into();
        let html = build_html(&e, &no_dirs());
        assert!(!html.to_ascii_lowercase().contains("<script"));
        assert!(!html.contains("</style><"));
    }

    #[test]
    fn embeds_allowed_local_images_and_keeps_others() {
        let dir = std::env::temp_dir().join(format!("mdv-export-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("p.png"), b"PNG").unwrap();
        let encoded = dir.join("p.png").to_string_lossy().replace('\\', "%5C").replace(':', "%3A");
        let body = format!(
            r#"<img src="http://mdviewer.localhost/local-file?path={encoded}#gh-dark-mode-only"><img src="https://example.com/x.png">"#
        );

        let blocked = build_html(&export(&body), &no_dirs());
        assert!(blocked.contains("local-file?path="), "not allowed → left as is");

        let allowed: AllowedDirs = Arc::new(Mutex::new(HashSet::new()));
        allowed.lock().unwrap().insert(std::fs::canonicalize(&dir).unwrap());
        let html = build_html(&export(&body), &allowed);
        assert!(html.contains(&format!("src=\"data:image/png;base64,{}#gh-dark-mode-only\"", base64(b"PNG"))));
        assert!(html.contains("https://example.com/x.png"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
