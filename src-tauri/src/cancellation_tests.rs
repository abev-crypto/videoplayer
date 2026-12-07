//! Request-bound integration tests. Real children and media exercise observable
//! cancellation results without a desktop window or implementation-only hooks.
use crate::{
    cancellation::{Cancellation, Operations},
    processes::{arguments, Processes},
    test_support::Fixture,
};
use std::{
    fs,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread,
    time::{Duration, Instant},
};

#[test]
fn cancelling_a_running_child_preserves_other_children_and_process_service() {
    let processes = Arc::new(Processes::default());
    let cancelled = Cancellation::default();
    let operation = cancelled.clone();
    let (events, started) = mpsc::channel();
    let target_processes = processes.clone();
    let target_events = events.clone();
    let target = thread::spawn(move || {
        target_processes.run_cancellable("powershell.exe",&arguments(&[
        "-NoProfile","-NonInteractive","-Command",
        "[Console]::WriteLine('target-started'); [Console]::Out.Flush(); Start-Sleep -Seconds 20; [Console]::WriteLine('target-finished')"
    ]),Duration::from_secs(25),Some(Box::new(move |line| { let _=target_events.send(line); })),Some(&operation))
    });
    let other_processes = processes.clone();
    let other_events = events.clone();
    let unrelated_completed = Arc::new(AtomicBool::new(false));
    let completed = unrelated_completed.clone();
    let other = thread::spawn(move || {
        other_processes.run("powershell.exe",&arguments(&[
        "-NoProfile","-NonInteractive","-Command",
        "[Console]::WriteLine('other-started'); [Console]::Out.Flush(); Start-Sleep -Milliseconds 900; [Console]::WriteLine('other-finished')"
    ]),Duration::from_secs(10),Some(Box::new(move |line| {
        if line=="other-finished" { completed.store(true,Ordering::Release); }
        let _=other_events.send(line);
    })))
    });
    let mut target_started = false;
    let mut other_started = false;
    while !target_started || !other_started {
        match started
            .recv_timeout(Duration::from_secs(8))
            .expect("Both direct child processes must start")
            .as_str()
        {
            "target-started" => target_started = true,
            "other-started" => other_started = true,
            _ => {}
        }
    }
    let now = Instant::now();
    cancelled.cancel();
    let failure = target.join().unwrap().unwrap_err();
    assert!(
        failure.message.to_lowercase().contains("cancel"),
        "{}",
        failure.message
    );
    assert!(
        now.elapsed() < Duration::from_secs(2),
        "A canceled sleeping child should stop promptly: {:?}",
        now.elapsed()
    );
    other.join().unwrap().unwrap();
    assert!(
        unrelated_completed.load(Ordering::Acquire),
        "Cancellation must not kill the unrelated child"
    );
    let reused = processes
        .run(
            "powershell.exe",
            &arguments(&[
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "[Console]::WriteLine('reused')",
            ]),
            Duration::from_secs(5),
            None,
        )
        .unwrap();
    assert_eq!(reused.trim(), "reused");
}

#[test]
fn cancellation_before_start_does_not_spawn_a_child_or_probe_a_source() {
    let Some(mut fixture) = Fixture::new() else {
        return;
    };
    let operations = Operations::default();
    operations.cancel("load:already-cancelled").unwrap();
    let operation = operations.begin(Some("load:already-cancelled")).unwrap();
    let marker = fixture.path("must-not-exist.txt");
    let literal = marker.to_string_lossy().replace('\'', "''");
    let command = format!("[IO.File]::WriteAllText('{literal}','unexpected child')");
    let error = fixture
        .state
        .processes
        .run_cancellable(
            "powershell.exe",
            &arguments(&["-NoProfile", "-NonInteractive", "-Command", &command]),
            Duration::from_secs(5),
            None,
            Some(operation.token()),
        )
        .unwrap_err();
    assert!(error.message.to_lowercase().contains("cancel"));
    assert!(!marker.exists());
    // Even an unavailable source/probe must report cancellation first; neither
    // filesystem source registration nor a probe process should begin.
    fixture.state.ffprobe = "Z:\\FRAME-nonexistent-probe.exe".into();
    let result = fixture
        .state
        .register_source_cancellable(&fixture.path("missing.mp4"), Some(operation.token()));
    assert!(result.err().expect("Canceled registration must fail").to_lowercase().contains("cancel"));
}

#[test]
fn cancelling_reverse_generation_removes_temporary_work_and_does_not_publish_cache() {
    let Some(fixture) = Fixture::new() else {
        return;
    };
    let source = fixture.video("reverse-source.mp4");
    let original = fs::read(&source).unwrap();
    let session = fixture.state.register_source(&source).unwrap();
    let token = Cancellation::default();
    let callback_token = token.clone();
    let directory = fixture.directory.join("reverse-previews");
    let progress_directory = directory.clone();
    let saw_work = Arc::new(AtomicBool::new(false));
    let observed_work = saw_work.clone();
    let result = fixture.state.reverse.prepare_cancellable(
        &fixture.state,
        &session.media.id,
        Box::new(move |_| {
            let exists = fs::read_dir(&progress_directory).ok().is_some_and(|files| {
                files.flatten().any(|entry| {
                    entry.path().is_dir()
                        && entry.file_name().to_string_lossy().starts_with(".job-")
                })
            });
            if exists {
                observed_work.store(true, Ordering::Release);
                callback_token.cancel();
            }
        }),
        Some(&token),
    );
    assert!(
        saw_work.load(Ordering::Acquire),
        "Cancel only after real reverse work has started"
    );
    assert!(result.unwrap_err().to_lowercase().contains("cancel"));
    let leftovers = fs::read_dir(&directory)
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect::<Vec<_>>();
    assert!(
        leftovers.is_empty(),
        "Canceled work must publish neither proxy nor metadata: {leftovers:?}"
    );
    assert_eq!(original, fs::read(&source).unwrap());
    assert!(
        fixture.state.session(&session.media.id).is_ok(),
        "Canceling a derivative must preserve its source session"
    );
    let retried = fixture
        .state
        .reverse
        .prepare(&fixture.state, &session.media.id, Box::new(|_| {}))
        .unwrap();
    assert!(std::path::Path::new(&retried.path).is_file());
    assert!(!fs::read_dir(&directory)
        .unwrap()
        .flatten()
        .any(|entry| entry.file_name().to_string_lossy().starts_with(".job-")));
}

#[test]
fn a_cancelled_late_load_releases_only_the_new_session_and_keeps_existing_media() {
    let Some(fixture) = Fixture::new() else {
        return;
    };
    let source = fixture.video("selected-source.mp4");
    let existing = fixture.state.register_source(&source).unwrap();
    let pending = fixture.state.register_source(&source).unwrap();
    let pending_id = pending.media.id.clone();
    let token = Cancellation::default();
    token.cancel();
    assert!(fixture
        .state
        .accept_loaded(pending, Some(&token))
        .err().expect("A canceled late load must fail")
        .to_lowercase()
        .contains("cancel"));
    assert!(fixture.state.session(&pending_id).is_err());
    assert!(fixture.state.session(&existing.media.id).is_ok());
    let fresh = fixture
        .state
        .register_source_cancellable(&source, Some(&Cancellation::default()))
        .unwrap();
    assert!(fixture.state.accept_loaded(fresh, None).is_ok());
}
