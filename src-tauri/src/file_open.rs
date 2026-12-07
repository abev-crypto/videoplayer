use crate::media::display_path;
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};

pub struct IncomingFiles {
    initial: Mutex<Option<String>>,
    pending: Mutex<Vec<String>>,
}

impl IncomingFiles {
    pub fn new(mut paths: Vec<String>) -> Self {
        let initial = if paths.is_empty() {
            None
        } else {
            Some(paths.remove(0))
        };
        Self {
            initial: Mutex::new(initial),
            pending: Mutex::new(paths),
        }
    }

    pub fn initial(&self) -> Option<String> {
        self.initial.lock().ok()?.take()
    }

    pub fn enqueue(&self, paths: &[String]) {
        if let Ok(mut pending) = self.pending.lock() {
            for path in paths {
                if !pending
                    .iter()
                    .any(|queued| queued.eq_ignore_ascii_case(path))
                {
                    pending.push(path.clone());
                }
            }
        }
    }

    pub fn take(&self) -> Vec<String> {
        self.pending
            .lock()
            .map(|mut paths| std::mem::take(&mut *paths))
            .unwrap_or_default()
    }
}

/** argv includes the executable; native association arguments are already tokenized. */
pub fn launch_paths(arguments: &[String], working_directory: &Path) -> Vec<String> {
    let mut paths = Vec::new();
    let mut args = arguments.iter().skip(1);
    while let Some(argument) = args.next() {
        let filename = if let Some(path) = argument.strip_prefix("--media=") {
            path.as_ref()
        } else if argument == "--media" {
            match args.next() {
                Some(path) => path.as_str(),
                None => continue,
            }
        } else if argument.starts_with('-') {
            continue;
        } else {
            argument.as_str()
        };
        if filename.is_empty() {
            continue;
        }
        let candidate = PathBuf::from(filename);
        let absolute = if candidate.is_absolute() {
            candidate
        } else {
            working_directory.join(candidate)
        };
        if let Ok(canonical) = absolute.canonicalize() {
            if canonical.is_file() || canonical.is_dir() {
                let path = display_path(&canonical);
                if !paths
                    .iter()
                    .any(|existing: &String| existing.eq_ignore_ascii_case(&path))
                {
                    paths.push(path);
                }
            }
        }
    }
    paths
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::Fixture;

    #[test]
    fn parses_multiple_unicode_files_flags_and_keeps_early_forwarded_paths() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        std::fs::write(fixture.path("first 日本語.mp4"), b"fixture").unwrap();
        std::fs::write(fixture.path("second.mov"), b"fixture").unwrap();
        let args = vec![
            "FRAME.exe".into(),
            "first 日本語.mp4".into(),
            "--media=second.mov".into(),
            "--ignored".into(),
            "missing.mp4".into(),
            "second.mov".into(),
        ];
        let paths = launch_paths(&args, &fixture.directory);
        assert_eq!(paths.len(), 2);
        let queue = IncomingFiles::new(paths.clone());
        queue.enqueue(&[paths[1].clone()]);
        assert_eq!(queue.initial(), Some(paths[0].clone()));
        assert_eq!(queue.initial(), None);
        assert_eq!(queue.take(), vec![paths[1].clone()]);
        assert!(queue.take().is_empty());
        std::fs::create_dir(fixture.path("sequence folder")).unwrap();
        let folders = launch_paths(
            &["FRAME.exe".into(), "sequence folder".into()],
            &fixture.directory,
        );
        assert_eq!(
            folders,
            vec![display_path(
                &fixture.path("sequence folder").canonicalize().unwrap()
            )]
        );
    }
}
