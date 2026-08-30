use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

static TEMPORARY_FILE_COUNTER: AtomicU64 = AtomicU64::new(0);

/// 将完整内容写入同目录临时文件，再原子发布到目标路径。
///
/// 成功后读者只能看到旧文件或完整的新文件；失败时保留旧文件并清理本次临时文件。
pub fn write(path: &Path, contents: &[u8]) -> io::Result<()> {
    let (temporary, mut file) = create_temporary_file(path)?;
    let result = (|| {
        file.write_all(contents)?;
        file.sync_all()?;
        drop(file);
        replace(&temporary, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

/// 内容未变化时跳过写入，变化时使用 [`write`] 的原子发布语义。
pub fn write_if_changed(path: &Path, contents: &[u8]) -> io::Result<()> {
    if fs::read(path).is_ok_and(|current| current == contents) {
        return Ok(());
    }
    write(path, contents)
}

/// 将已经完整写好、且与目标位于同一文件系统的文件原子发布到目标路径。
///
/// 失败时不预先删除目标文件，也不删除 source，调用方可以继续重试或恢复。
pub fn replace(source: &Path, destination: &Path) -> io::Result<()> {
    replace_impl(source, destination)
}

fn create_temporary_file(path: &Path) -> io::Result<(PathBuf, File)> {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("file");
    for _ in 0..128 {
        let sequence = TEMPORARY_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
        let temporary = parent.join(format!(".{name}.part-{}-{sequence}", std::process::id()));
        match OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temporary)
        {
            Ok(file) => return Ok((temporary, file)),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        format!("cannot allocate a temporary file beside {}", path.display()),
    ))
}

#[cfg(not(windows))]
fn replace_impl(source: &Path, destination: &Path) -> io::Result<()> {
    fs::rename(source, destination)
}

#[cfg(windows)]
fn replace_impl(source: &Path, destination: &Path) -> io::Result<()> {
    use std::{iter, os::windows::ffi::OsStrExt};
    use windows_sys::Win32::Storage::FileSystem::{
        MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW,
    };

    let source = source
        .as_os_str()
        .encode_wide()
        .chain(iter::once(0))
        .collect::<Vec<_>>();
    let destination = destination
        .as_os_str()
        .encode_wide()
        .chain(iter::once(0))
        .collect::<Vec<_>>();
    let result = unsafe {
        MoveFileExW(
            source.as_ptr(),
            destination.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if result == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_directory(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "local-dsh-atomic-file-{name}-{}-{}",
            std::process::id(),
            TEMPORARY_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
        ))
    }

    #[test]
    fn writes_and_replaces_complete_file_contents() {
        let directory = test_directory("write");
        fs::create_dir_all(&directory).expect("create atomic file test directory");
        let path = directory.join("settings.json");

        write(&path, b"old").expect("write initial file");
        write(&path, b"new contents").expect("replace file");

        assert_eq!(
            fs::read(&path).expect("read replaced file"),
            b"new contents"
        );
        assert_eq!(
            fs::read_dir(&directory)
                .expect("read test directory")
                .count(),
            1
        );
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn failed_replace_preserves_existing_destination() {
        let directory = test_directory("failure");
        fs::create_dir_all(&directory).expect("create atomic file test directory");
        let source = directory.join("missing.part");
        let destination = directory.join("installed.json");
        fs::write(&destination, b"old").expect("write existing destination");

        assert!(replace(&source, &destination).is_err());
        assert_eq!(fs::read(&destination).expect("read destination"), b"old");
        let _ = fs::remove_dir_all(directory);
    }
}
