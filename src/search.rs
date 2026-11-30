//! Full-text search across the Markdown files of an open folder.
//!
//! Matching is case-insensitive and Arabic-aware: diacritics (tashkeel) and
//! tatweel are ignored, the alef forms أ إ آ ٱ match ا, ى matches ي and
//! ة matches ه. So "مدرسة" finds "مَدْرَسَه" and "Readme" finds "README".

use std::{
    fs,
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::Instant,
};

use serde::Serialize;
use tao::event_loop::EventLoopProxy;

use crate::{
    UserEvent,
    folder::{self, FileTreeNode},
};

/// Shortest (normalized) query worth searching for.
pub const MIN_QUERY_CHARS: usize = 2;
const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;
const MAX_HITS_PER_FILE: usize = 20;
const MAX_TOTAL_HITS: usize = 500;
/// Characters of context kept on each side of a match.
const CONTEXT_CHARS: usize = 60;

#[derive(Debug, Clone, Serialize)]
pub struct Hit {
    /// 1-based line number.
    pub line: usize,
    /// 0-based index of this match among all matches in the file.
    pub occurrence: usize,
    pub before: String,
    pub matched: String,
    pub after: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct FileHits {
    pub path: String,
    pub name: String,
    /// Folder of the file relative to the search root ("" for the root).
    pub rel_dir: String,
    /// All matches in the file, even when `hits` is cut short.
    pub hit_count: usize,
    pub hits: Vec<Hit>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchResults {
    pub id: u64,
    pub query: String,
    pub files: Vec<FileHits>,
    pub total_hits: usize,
    pub files_searched: usize,
    /// Some matches were left out because of the result limits.
    pub truncated: bool,
    pub elapsed_ms: u64,
}

/// Search-folding of one character: `None` drops it (diacritics), otherwise
/// the character it should compare as.
fn fold_char(ch: char) -> Option<char> {
    match ch {
        '\u{064B}'..='\u{065F}' | '\u{0670}' | '\u{0640}' | '\u{06D6}'..='\u{06ED}' => None,
        'أ' | 'إ' | 'آ' | 'ٱ' => Some('ا'),
        'ى' => Some('ي'),
        'ة' => Some('ه'),
        _ => {
            let mut lower = ch.to_lowercase();
            match (lower.next(), lower.next()) {
                (Some(l), None) => Some(l),
                _ => Some(ch),
            }
        }
    }
}

/// Folded text plus, for each folded char, the index of its source char.
fn fold_with_map(chars: &[char]) -> (Vec<char>, Vec<usize>) {
    let mut folded = Vec::with_capacity(chars.len());
    let mut map = Vec::with_capacity(chars.len());
    for (i, &ch) in chars.iter().enumerate() {
        if let Some(f) = fold_char(ch) {
            folded.push(f);
            map.push(i);
        }
    }
    (folded, map)
}

pub fn fold_query(query: &str) -> Vec<char> {
    query.trim().chars().filter_map(fold_char).collect()
}

fn find_all(haystack: &[char], needle: &[char]) -> Vec<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut i = 0;
    while i + needle.len() <= haystack.len() {
        if haystack[i..i + needle.len()] == *needle {
            out.push(i);
            i += needle.len();
        } else {
            i += 1;
        }
    }
    out
}

fn snippet_side(chars: &[char], from: usize, to: usize, left: bool) -> String {
    let len = to - from;
    if len <= CONTEXT_CHARS {
        return chars[from..to].iter().collect();
    }
    if left {
        let s: String = chars[to - CONTEXT_CHARS..to].iter().collect();
        format!("…{}", s.trim_start())
    } else {
        let s: String = chars[from..from + CONTEXT_CHARS].iter().collect();
        format!("{}…", s.trim_end())
    }
}

/// All matches of `needle` (already folded) in `content`, with context.
/// Returns (total matches, up to `limit` hits).
pub fn search_text(content: &str, needle: &[char], limit: usize) -> (usize, Vec<Hit>) {
    let mut total = 0usize;
    let mut hits = Vec::new();
    for (line_idx, line) in content.lines().enumerate() {
        let chars: Vec<char> = line.chars().collect();
        let (folded, map) = fold_with_map(&chars);
        for start in find_all(&folded, needle) {
            let end = start + needle.len();
            // Original span: first matched char through any diacritics that
            // trail the last matched char.
            let orig_start = map[start];
            let orig_end = map.get(end).copied().unwrap_or(chars.len());
            if hits.len() < limit {
                hits.push(Hit {
                    line: line_idx + 1,
                    occurrence: total,
                    before: snippet_side(&chars, 0, orig_start, true).trim_start().to_string(),
                    matched: chars[orig_start..orig_end].iter().collect::<String>().trim_end().to_string(),
                    after: snippet_side(&chars, orig_end, chars.len(), false).trim_end().to_string(),
                });
            }
            total += 1;
        }
    }
    (total, hits)
}

fn collect_files(nodes: &[FileTreeNode], out: &mut Vec<(String, String)>) {
    for node in nodes {
        if node.is_dir {
            collect_files(&node.children, out);
        } else {
            out.push((node.path.clone(), node.name.clone()));
        }
    }
}

fn relative_dir(root: &str, file: &str) -> String {
    let parent = Path::new(file).parent().map(folder::normalize_path_str).unwrap_or_default();
    let rel = if parent.len() >= root.len() && parent[..root.len()].eq_ignore_ascii_case(root) {
        parent[root.len()..].trim_start_matches(['\\', '/']).to_string()
    } else {
        parent
    };
    rel.replace('\\', "/")
}

/// Searches every supported file under `root` (same files the Files tree
/// shows). `is_current` is polled between files so a newer search can
/// cancel this one; `None` means it was cancelled.
pub fn search_folder(
    id: u64,
    root: &Path,
    query: &str,
    is_current: impl Fn() -> bool,
) -> Option<SearchResults> {
    let started = Instant::now();
    let needle = fold_query(query);
    let mut results = SearchResults {
        id,
        query: query.to_string(),
        files: Vec::new(),
        total_hits: 0,
        files_searched: 0,
        truncated: false,
        elapsed_ms: 0,
    };
    if needle.len() < MIN_QUERY_CHARS {
        return Some(results);
    }
    let tree = folder::scan_folder(root)?;
    results.truncated = tree.truncated;
    let mut files = Vec::new();
    collect_files(&tree.nodes, &mut files);

    let mut shown = 0usize;
    for (path, name) in files {
        if !is_current() {
            return None;
        }
        let too_big = fs::metadata(&path).map(|m| m.len() > MAX_FILE_BYTES).unwrap_or(true);
        if too_big {
            continue;
        }
        let Ok(content) = fs::read_to_string(&path) else {
            continue;
        };
        results.files_searched += 1;
        let room = MAX_HITS_PER_FILE.min(MAX_TOTAL_HITS.saturating_sub(shown));
        let (count, hits) = search_text(&content, &needle, room);
        if count == 0 {
            continue;
        }
        if hits.len() < count {
            results.truncated = true;
        }
        shown += hits.len();
        results.total_hits += count;
        results.files.push(FileHits {
            rel_dir: relative_dir(&tree.root_path, &path),
            path,
            name,
            hit_count: count,
            hits,
        });
    }
    results.elapsed_ms = started.elapsed().as_millis() as u64;
    Some(results)
}

/// Runs a search on a background thread and posts `UserEvent::SearchDone`.
/// Starting another search (bumping `generation`) cancels this one.
pub fn spawn_search(
    proxy: EventLoopProxy<UserEvent>,
    generation: Arc<AtomicU64>,
    id: u64,
    root: std::path::PathBuf,
    query: String,
) {
    let mine = generation.fetch_add(1, Ordering::SeqCst) + 1;
    std::thread::spawn(move || {
        let is_current = || generation.load(Ordering::SeqCst) == mine;
        if let Some(results) = search_folder(id, &root, &query, is_current)
            && is_current()
        {
            let _ = proxy.send_event(UserEvent::SearchDone(results));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hits(content: &str, query: &str) -> (usize, Vec<Hit>) {
        search_text(content, &fold_query(query), 100)
    }

    #[test]
    fn matches_case_insensitively_with_context_and_line_numbers() {
        let (n, h) = hits("intro\nSee the README file. Readme again.", "readme");
        assert_eq!(n, 2);
        assert_eq!((h[0].line, h[0].occurrence), (2, 0));
        // Spaces next to the match are kept so before+matched+after reads as the line.
        assert_eq!(h[0].before, "See the ");
        assert_eq!(h[0].matched, "README");
        assert_eq!(h[0].after, " file. Readme again.");
        assert_eq!((h[1].matched.as_str(), h[1].occurrence), ("Readme", 1));
    }

    #[test]
    fn arabic_ignores_diacritics_tatweel_and_letter_variants() {
        // Diacritics and tatweel in the text, none in the query.
        let (n, h) = hits("ذهبتُ إلى المَدْرَسـَـة صباحاً", "مدرسه");
        assert_eq!(n, 1);
        assert_eq!(h[0].matched, "المَدْرَسـَـة".trim_start_matches("ال"));
        // Hamza forms and alef maqsura.
        assert_eq!(hits("أحمد ذهب إلى", "احمد").0, 1);
        assert_eq!(hits("ذهب الى البيت", "إلى").0, 1);
    }

    #[test]
    fn long_lines_are_trimmed_around_the_match() {
        let line = format!("{} needle {}", "a".repeat(200), "b".repeat(200));
        let (_, h) = hits(&line, "needle");
        assert!(h[0].before.starts_with('…') && h[0].before.chars().count() <= CONTEXT_CHARS + 1);
        assert!(h[0].after.ends_with('…') && h[0].after.chars().count() <= CONTEXT_CHARS + 1);
    }

    #[test]
    fn respects_per_file_limit_but_counts_everything() {
        let (n, h) = search_text(&"x ab ".repeat(50), &fold_query("ab"), 5);
        assert_eq!((n, h.len()), (50, 5));
    }

    #[test]
    fn searches_folder_and_reports_relative_dirs() {
        let root = std::env::temp_dir().join(format!("mdv-search-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("guide")).unwrap();
        fs::write(root.join("a.md"), "# Alpha\nwidget here").unwrap();
        fs::write(root.join("guide").join("b.md"), "no match").unwrap();
        fs::write(root.join("guide").join("c.md"), "Widget and widget").unwrap();
        fs::write(root.join("skip.rs"), "widget").unwrap();

        let r = search_folder(7, &root, "WIDGET", || true).unwrap();
        assert_eq!((r.id, r.total_hits, r.files_searched), (7, 3, 3));
        let mut found: Vec<_> = r.files.iter().map(|f| (f.rel_dir.as_str(), f.name.as_str(), f.hit_count)).collect();
        found.sort();
        assert_eq!(found, vec![("", "a.md", 1), ("guide", "c.md", 2)]);

        assert!(search_folder(8, &root, "widget", || false).is_none(), "cancelled search");
        assert!(search_folder(9, &root, "w", || true).unwrap().files.is_empty(), "too short");
        let _ = fs::remove_dir_all(&root);
    }
}
