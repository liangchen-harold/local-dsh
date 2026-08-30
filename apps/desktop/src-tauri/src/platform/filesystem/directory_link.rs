use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

static TEMPORARY_LINK_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Eq, PartialEq)]
pub enum DirectoryEntry {
    Missing,
    Link(PathBuf),
    Other,
}

/// 以统一语义识别 Unix 目录 symlink、Windows 目录 symlink 和 NTFS junction。
pub fn inspect(path: &Path) -> io::Result<DirectoryEntry> {
    inspect_impl(path)
}

/// 创建指向 source 的目录链接。Unix 使用 symlink，Windows 使用无需提权的 junction。
pub fn create(source: &Path, destination: &Path) -> io::Result<()> {
    let source = absolute_path(source)?;
    create_impl(&source, destination)
}

/// 安装或替换一个已由调用方确认可管理的目录链接。
///
/// Unix 通过 rename 原子替换；Windows 安全删除旧 junction/symlink 后发布新 junction。
pub fn replace(source: &Path, destination: &Path) -> io::Result<()> {
    let parent = destination.parent().unwrap_or_else(|| Path::new("."));
    let name = destination
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("link");
    for _ in 0..128 {
        let sequence = TEMPORARY_LINK_COUNTER.fetch_add(1, Ordering::Relaxed);
        let temporary = parent.join(format!(".{name}.link-{}-{sequence}", std::process::id()));
        if inspect(&temporary)? != DirectoryEntry::Missing {
            continue;
        }
        match create(source, &temporary) {
            Ok(()) => {
                let result = replace_impl(&temporary, destination);
                if result.is_err() {
                    let _ = remove(&temporary);
                }
                return result;
            }
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        format!(
            "cannot allocate a temporary directory link beside {}",
            destination.display()
        ),
    ))
}

/// 仅删除目录链接本身，不触碰其目标目录。
pub fn remove(path: &Path) -> io::Result<()> {
    remove_impl(path)
}

#[cfg(not(windows))]
fn inspect_impl(path: &Path) -> io::Result<DirectoryEntry> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => Ok(DirectoryEntry::Link(
            resolve_target(path, fs::read_link(path)?),
        )),
        Ok(_) => Ok(DirectoryEntry::Other),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(DirectoryEntry::Missing),
        Err(error) => Err(error),
    }
}

#[cfg(windows)]
fn inspect_impl(path: &Path) -> io::Result<DirectoryEntry> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => Ok(DirectoryEntry::Link(
            resolve_target(path, fs::read_link(path)?),
        )),
        Ok(_) => match junction::get_target(path) {
            // 不使用 junction::exists：其内部通过 Path::exists 判断，目标已经失效时会把
            // 仍然存在的 junction 误判为不存在，导致 runtime 升级后无法修复旧链接。
            Ok(target) => Ok(DirectoryEntry::Link(target)),
            Err(_) => Ok(DirectoryEntry::Other),
        },
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(DirectoryEntry::Missing),
        Err(error) => Err(error),
    }
}

#[cfg(not(windows))]
fn create_impl(source: &Path, destination: &Path) -> io::Result<()> {
    std::os::unix::fs::symlink(source, destination)
}

#[cfg(windows)]
fn create_impl(source: &Path, destination: &Path) -> io::Result<()> {
    junction::create(source, destination)
}

#[cfg(not(windows))]
fn replace_impl(temporary: &Path, destination: &Path) -> io::Result<()> {
    fs::rename(temporary, destination)
}

#[cfg(windows)]
fn replace_impl(temporary: &Path, destination: &Path) -> io::Result<()> {
    match inspect(destination)? {
        DirectoryEntry::Link(_) => remove(destination)?,
        DirectoryEntry::Missing => {}
        DirectoryEntry::Other => {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                format!(
                    "refusing to replace a non-link directory entry: {}",
                    destination.display()
                ),
            ));
        }
    }
    fs::rename(temporary, destination)
}

#[cfg(not(windows))]
fn remove_impl(path: &Path) -> io::Result<()> {
    fs::remove_file(path)
}

#[cfg(windows)]
fn remove_impl(path: &Path) -> io::Result<()> {
    use std::os::windows::fs::FileTypeExt;

    if junction::get_target(path).is_ok() {
        // junction::delete only removes the reparse point; the empty directory
        // that carried it must also be removed before a replacement can be renamed here.
        junction::delete(path)?;
        return fs::remove_dir(path);
    }
    let metadata = fs::symlink_metadata(path)?;
    if metadata.file_type().is_symlink_dir() {
        fs::remove_dir(path)
    } else {
        fs::remove_file(path)
    }
}

fn absolute_path(path: &Path) -> io::Result<PathBuf> {
    if path.is_absolute() {
        Ok(path.to_path_buf())
    } else {
        Ok(std::env::current_dir()?.join(path))
    }
}

fn resolve_target(link: &Path, target: PathBuf) -> PathBuf {
    if target.is_absolute() {
        target
    } else {
        link.parent().unwrap_or_else(|| Path::new(".")).join(target)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    static TEST_COUNTER: AtomicU64 = AtomicU64::new(0);

    fn test_directory(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "local-dsh-directory-link-{name}-{}-{}",
            std::process::id(),
            TEST_COUNTER.fetch_add(1, Ordering::Relaxed)
        ))
    }

    #[test]
    fn directory_link_round_trip_does_not_remove_target() {
        let directory = test_directory("round-trip");
        let source = directory.join("source");
        let link = directory.join("link");
        fs::create_dir_all(&source).expect("create directory link source");
        fs::write(source.join("package.json"), b"{}").expect("write source file");

        create(&source, &link).expect("create directory link");
        let target = match inspect(&link).expect("inspect directory link") {
            DirectoryEntry::Link(target) => target,
            entry => panic!("expected directory link, got {entry:?}"),
        };
        assert_eq!(
            fs::canonicalize(target).expect("canonicalize link target"),
            fs::canonicalize(&source).expect("canonicalize source")
        );

        remove(&link).expect("remove directory link");
        assert_eq!(
            inspect(&link).expect("inspect removed link"),
            DirectoryEntry::Missing
        );
        assert!(source.join("package.json").is_file());
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn ordinary_directory_is_not_reported_as_a_link() {
        let directory = test_directory("ordinary");
        fs::create_dir_all(&directory).expect("create ordinary directory");
        assert_eq!(
            inspect(&directory).expect("inspect directory"),
            DirectoryEntry::Other
        );
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn replaces_existing_directory_link_without_removing_either_target() {
        let directory = test_directory("replace");
        let old_source = directory.join("old-source");
        let new_source = directory.join("new-source");
        let link = directory.join("link");
        fs::create_dir_all(&old_source).expect("create old directory link source");
        fs::create_dir_all(&new_source).expect("create new directory link source");
        fs::write(old_source.join("old.txt"), b"old").expect("write old source file");
        fs::write(new_source.join("new.txt"), b"new").expect("write new source file");

        create(&old_source, &link).expect("create initial directory link");
        replace(&new_source, &link).expect("replace directory link");

        assert!(link.join("new.txt").is_file());
        assert!(old_source.join("old.txt").is_file());
        assert!(new_source.join("new.txt").is_file());
        remove(&link).expect("remove replacement directory link");
        let _ = fs::remove_dir_all(directory);
    }
}
