use std::{
    collections::HashMap,
    ffi::OsString,
    io::{BufRead, BufReader, Read},
    process::{Child, ChildStdout, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Debug)]
pub struct ProcessFailure {
    pub missing: bool,
    pub message: String,
}
impl ProcessFailure {
    fn message(message: impl Into<String>) -> Self {
        Self {
            missing: false,
            message: message.into(),
        }
    }
}
#[derive(Default)]
pub struct Processes {
    children: Mutex<HashMap<u32, Arc<Mutex<Child>>>>,
    closed: AtomicBool,
}
type DiagnosticHandler = Box<dyn FnMut(&[u8]) -> bool + Send>;

fn read_bounded(mut reader: impl Read, limit: usize) -> Vec<u8> {
    let mut result = Vec::new();
    let mut chunk = [0u8; 4096];
    while let Ok(length) = reader.read(&mut chunk) {
        if length == 0 {
            break;
        }
        result.extend_from_slice(&chunk[..length]);
        if result.len() > limit {
            result.drain(..result.len() - limit);
        }
    }
    result
}

fn read_diagnostics(stderr: impl Read, mut handle: DiagnosticHandler) -> Vec<u8> {
    const LIMIT: usize = 16_000;
    let mut reader = BufReader::new(stderr);
    let mut line = Vec::new();
    let mut errors = Vec::new();
    loop {
        line.clear();
        if !matches!(reader.by_ref().take(LIMIT as u64).read_until(b'\n', &mut line), Ok(n) if n > 0) {
            break;
        }
        if !handle(&line) {
            errors.extend_from_slice(&line);
            if errors.len() > LIMIT {
                errors.drain(..errors.len() - LIMIT);
            }
        }
    }
    errors
}
impl Processes {
    pub fn run(
        &self,
        executable: &str,
        args: &[OsString],
        timeout: Duration,
        on_line: Option<Box<dyn FnMut(String) + Send>>,
    ) -> Result<String, ProcessFailure> {
        self.run_cancellable(executable, args, timeout, on_line, None)
    }
    pub fn run_cancellable(
        &self, executable: &str, args: &[OsString], timeout: Duration,
        mut on_line: Option<Box<dyn FnMut(String) + Send>>, cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<String, ProcessFailure> {
        self.execute(executable, args, timeout, cancellation, None, move |stdout| {
            let mut output = Vec::new();
            let mut reader = BufReader::new(stdout);
            let mut line = Vec::new();
            let mut overflow = false;
            let retain_output = on_line.is_none();
            while reader
                .read_until(b'\n', &mut line)
                .map_err(|error| error.to_string())?
                > 0
            {
                if let Some(callback) = on_line.as_mut() {
                    callback(String::from_utf8_lossy(&line).trim().to_string());
                }
                if retain_output {
                    if output.len() + line.len() <= 8_000_000 {
                        output.extend_from_slice(&line);
                    } else {
                        overflow = true;
                    }
                }
                line.clear();
            }
            if overflow {
                return Err(
                    "This frame range is too large to analyze. Seek to a timestamp instead.".into(),
                );
            }
            Ok(String::from_utf8_lossy(&output).to_string())
        })
    }
    /// Binary output is consumed incrementally rather than retained in the process layer.
    pub fn stream<T, F>(
        &self,
        executable: &str,
        args: &[OsString],
        timeout: Duration,
        read: F,
    ) -> Result<T, ProcessFailure>
    where
        T: Send + 'static,
        F: FnOnce(&mut dyn Read) -> Result<T, String> + Send + 'static,
    {
        self.stream_cancellable(executable, args, timeout, read, None)
    }
    pub fn stream_cancellable<T, F>(
        &self,
        executable: &str,
        args: &[OsString],
        timeout: Duration,
        read: F,
        cancellation: Option<&crate::cancellation::Cancellation>,
    ) -> Result<T, ProcessFailure>
    where
        T: Send + 'static,
        F: FnOnce(&mut dyn Read) -> Result<T, String> + Send + 'static,
    {
        self.execute(executable, args, timeout, cancellation, None, move |mut stdout| {
            read(&mut stdout)
        })
    }

    pub fn stream_with_diagnostics<T, F>(
        &self,
        executable: &str,
        args: &[OsString],
        cancellation: &crate::cancellation::Cancellation,
        handle: DiagnosticHandler,
        read: F,
    ) -> Result<T, ProcessFailure>
    where
        T: Send + 'static,
        F: FnOnce(&mut dyn Read) -> Result<T, String> + Send + 'static,
    {
        self.execute(executable, args, Duration::ZERO, Some(cancellation), Some(handle), move |mut stdout| {
            read(&mut stdout)
        })
    }
    fn execute<T, F>(
        &self,
        executable: &str,
        args: &[OsString],
        timeout: Duration,
        cancellation: Option<&crate::cancellation::Cancellation>,
        handle_diagnostic: Option<DiagnosticHandler>,
        read_stdout: F,
    ) -> Result<T, ProcessFailure>
    where
        T: Send + 'static,
        F: FnOnce(ChildStdout) -> Result<T, String> + Send + 'static,
    {
        if self.closed.load(Ordering::Acquire) {
            return Err(ProcessFailure::message("The player has closed."));
        }
        crate::cancellation::check(cancellation).map_err(ProcessFailure::message)?;
        let mut command = Command::new(executable);
        command
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut child = command.spawn().map_err(|error| ProcessFailure {
            missing: error.kind() == std::io::ErrorKind::NotFound,
            message: error.to_string(),
        })?;
        #[cfg(windows)]
        let job=match crate::process_job::ProcessJob::attach(child.id()) {
            Ok(job)=>job,
            Err(error)=>{let _=child.kill();let _=child.wait();return Err(ProcessFailure::message(error));}
        };
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| ProcessFailure::message("Could not start media processing."))?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| ProcessFailure::message("Could not start media processing."))?;
        let id = child.id();
        let child = Arc::new(Mutex::new(child));
        self.children
            .lock()
            .map_err(|_| ProcessFailure::message("Could not read the processing state."))?
            .insert(id, child.clone());
        let output_reader = thread::spawn(move || read_stdout(stdout));
        let error_reader = thread::spawn(move || match handle_diagnostic {
            Some(handle) => read_diagnostics(stderr, handle),
            None => read_bounded(stderr, 16_000),
        });
        let started = Instant::now();
        let mut interruption = None;
        let status = loop {
            let mut handle = child
                .lock()
                .map_err(|_| ProcessFailure::message("Could not read the processing state."))?;
            if self.closed.load(Ordering::Acquire) || cancellation.is_some_and(|token| token.is_cancelled()) {
                interruption = Some("Media processing was cancelled.");
                let _ = handle.kill();
            } else if !timeout.is_zero() && started.elapsed() > timeout {
                interruption = Some("Media processing timed out.");
                let _ = handle.kill();
            }
            match handle.try_wait() {
                Ok(Some(status)) => break Ok(status),
                Ok(None) => {}
                Err(error) => {
                    let _ = handle.kill();
                    let _ = handle.wait();
                    break Err(error);
                }
            }
            drop(handle);
            thread::sleep(Duration::from_millis(40));
        };
        if let Ok(mut children) = self.children.lock() {
            children.remove(&id);
        }
        #[cfg(windows)]
        drop(job);
        let output = output_reader
            .join()
            .map_err(|_| ProcessFailure::message("Could not read the processing result."))?;
        let errors = error_reader.join().unwrap_or_default();
        if let Some(message) = interruption {
            return Err(ProcessFailure::message(message));
        }
        let status = status.map_err(|error| ProcessFailure::message(error.to_string()))?;
        if !status.success() {
            let message = String::from_utf8_lossy(&errors).trim().to_string();
            return Err(ProcessFailure::message(if message.is_empty() {
                "Media processing failed.".to_string()
            } else {
                message
            }));
        }
        output.map_err(ProcessFailure::message)
    }
    pub fn close(&self) {
        self.closed.store(true, Ordering::Release);
        if let Ok(children) = self.children.lock() {
            for child in children.values() {
                if let Ok(mut child) = child.lock() {
                    let _ = child.kill();
                }
            }
        }
    }
    #[cfg(test)]
    pub(crate) fn active_children(&self) -> usize {
        self.children.lock().unwrap().len()
    }
}
pub fn arguments(values: &[&str]) -> Vec<OsString> {
    values.iter().map(OsString::from).collect()
}
