//! Request-scoped cancellation. Cancelling a load never closes the shared process service.
use std::{
    collections::{HashMap, VecDeque},
    sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex, MutexGuard, TryLockError},
    thread,
    time::Duration,
};

const CANCELLED: &str = "Media loading was cancelled.";

#[derive(Clone, Default)]
pub struct Cancellation(Arc<AtomicBool>);
impl Cancellation {
    pub fn cancel(&self) { self.0.store(true, Ordering::Release); }
    pub fn is_cancelled(&self) -> bool { self.0.load(Ordering::Acquire) }
    pub fn check(&self) -> Result<(), String> { if self.is_cancelled() { Err(CANCELLED.into()) } else { Ok(()) } }
}

pub fn check(token: Option<&Cancellation>) -> Result<(), String> {
    token.map_or(Ok(()), Cancellation::check)
}

pub fn lock<'a, T>(mutex: &'a Mutex<T>, token: Option<&Cancellation>) -> Result<MutexGuard<'a, T>, String> {
    loop {
        check(token)?;
        match mutex.try_lock() {
            Ok(guard) => return Ok(guard),
            Err(TryLockError::Poisoned(_)) => return Err("Could not access media processing state.".into()),
            Err(TryLockError::WouldBlock) => thread::sleep(Duration::from_millis(20)),
        }
    }
}

#[derive(Default)]
struct Entries { active: HashMap<String, Cancellation>, cancelled: VecDeque<String> }
#[derive(Default)]
pub struct Operations(Mutex<Entries>);
pub struct Operation<'a> { registry: &'a Operations, id: Option<String>, token: Cancellation }
impl Operation<'_> { pub fn token(&self) -> &Cancellation { &self.token } }
impl Operations {
    pub fn begin(&self, id: Option<&str>) -> Result<Operation<'_>, String> {
        let token = Cancellation::default();
        if let Some(id) = id {
            validate(id)?;
            let mut entries = self.0.lock().map_err(|_| "Could not access loading operations.")?;
            if entries.active.len() >= 16 { return Err("Too many media loads are pending. Cancel a load before opening another.".into()); }
            if entries.active.contains_key(id) { return Err("This loading operation is already running.".into()); }
            if entries.cancelled.iter().any(|value| value == id) { token.cancel(); }
            entries.active.insert(id.into(), token.clone());
        }
        Ok(Operation { registry: self, id: id.map(String::from), token })
    }
    pub fn cancel(&self, id: &str) -> Result<(), String> {
        validate(id)?;
        let mut entries = self.0.lock().map_err(|_| "Could not access loading operations.")?;
        if let Some(token) = entries.active.get(id) { token.cancel(); }
        if !entries.cancelled.iter().any(|value| value == id) { entries.cancelled.push_back(id.into()); }
        while entries.cancelled.len() > 128 { entries.cancelled.pop_front(); }
        Ok(())
    }
    pub fn close(&self) {
        if let Ok(entries) = self.0.lock() { for token in entries.active.values() { token.cancel(); } }
    }
}
impl Drop for Operation<'_> {
    fn drop(&mut self) {
        if let Some(id) = &self.id {
            if let Ok(mut entries) = self.registry.0.lock() { entries.active.remove(id); }
        }
    }
}
fn validate(id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > 160 || !id.is_ascii() { return Err("The loading operation identifier is invalid.".into()); }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancels_only_requested_operation_and_handles_cancel_before_start() {
        let operations = Operations::default();
        let first = operations.begin(Some("primary:1")).unwrap();
        let other = operations.begin(Some("comparison:1")).unwrap();
        operations.cancel("primary:1").unwrap();
        assert!(first.token().check().is_err()); assert!(other.token().check().is_ok());
        operations.cancel("primary:late").unwrap();
        assert!(operations.begin(Some("primary:late")).unwrap().token().check().is_err());
        drop(first); drop(other);
        assert!(operations.begin(Some("primary:new")).unwrap().token().check().is_ok());
        assert!(operations.0.lock().unwrap().cancelled.len() <= 128);
    }
    #[test]
    fn a_cancelled_waiter_does_not_wait_for_another_conversion() {
        let mutex = Mutex::new(()); let _held = mutex.lock().unwrap();
        let token = Cancellation::default(); token.cancel();
        assert!(lock(&mutex, Some(&token)).is_err());
    }
}
