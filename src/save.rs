use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};

use crate::markdown::content_hash;

#[derive(Debug, PartialEq, Eq)]
pub enum SaveError {
    /// The file on disk no longer matches the text the editor started from.
    Conflict,
    Io(String),
}

impl SaveError {
    pub fn message(&self) -> String {
        match self {
            SaveError::Conflict => "The file was changed on disk by another program".to_string(),
            SaveError::Io(msg) => msg.clone(),
        }
    }
}

/// Writes `content` to `target` without ever leaving a half-written file:
/// the bytes go to a sibling temp file first, which then replaces the target.
pub fn write_atomic(target: &Path, content: &str) -> io::Result<()> {
    let dir = target
        .parent()
        .filter(|d| !d.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "document.md".to_string());
    let tmp: PathBuf = dir.join(format!(".{name}.mdv-save-{}.tmp", std::process::id()));

    let result = (|| {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp, target)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// Saves over an existing document. Unless `force` is set, refuses when the
/// file on disk differs from the version the editor was based on
/// (`base_hash`), so edits made by another program are never silently lost.
/// A missing file or missing base hash is not a conflict.
pub fn save_in_place(
    target: &Path,
    content: &str,
    base_hash: Option<&str>,
    force: bool,
) -> Result<(), SaveError> {
    if !force
        && let Some(base) = base_hash
        && let Ok(on_disk) = fs::read_to_string(target)
    {
        let disk_hash = content_hash(&on_disk);
        // Also fine if the disk already holds exactly what we are saving.
        if disk_hash != base && disk_hash != content_hash(content) {
            return Err(SaveError::Conflict);
        }
    }
    write_atomic(target, content).map_err(|e| SaveError::Io(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mdv-save-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn atomic_write_replaces_content_and_leaves_no_temp_file() {
        let dir = temp_dir("atomic");
        let file = dir.join("a.md");
        fs::write(&file, "old").unwrap();
        write_atomic(&file, "new").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "new");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_detects_external_change_unless_forced() {
        let dir = temp_dir("conflict");
        let file = dir.join("a.md");
        fs::write(&file, "original").unwrap();
        let base = content_hash("original");

        fs::write(&file, "changed elsewhere").unwrap();
        assert_eq!(
            save_in_place(&file, "my edit", Some(&base), false),
            Err(SaveError::Conflict)
        );
        assert_eq!(fs::read_to_string(&file).unwrap(), "changed elsewhere");

        save_in_place(&file, "my edit", Some(&base), true).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "my edit");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_succeeds_when_disk_matches_base_or_file_is_missing() {
        let dir = temp_dir("ok");
        let file = dir.join("a.md");
        fs::write(&file, "original").unwrap();
        save_in_place(&file, "edit 1", Some(&content_hash("original")), false).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "edit 1");

        let gone = dir.join("deleted.md");
        save_in_place(&gone, "recreated", Some(&content_hash("whatever")), false).unwrap();
        assert_eq!(fs::read_to_string(&gone).unwrap(), "recreated");
        let _ = fs::remove_dir_all(&dir);
    }
}
