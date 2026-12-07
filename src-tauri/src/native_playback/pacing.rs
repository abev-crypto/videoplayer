//! Short, slot-local history of successful swap-chain submissions.
//! No timers, UI events or per-frame serialization.
use std::{collections::VecDeque, time::Instant};

const HISTORY: usize = 512;

#[derive(Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Interval {
    gap_ms: f64,
    before_render_ms: f64,
    render_ms: f64,
    after_render_ms: f64,
}

#[derive(Default)]
pub(super) struct Pacing {
    previous: Option<Instant>,
    intervals: VecDeque<Interval>,
}

impl Pacing {
    pub fn restart(&mut self) {
        self.previous = None;
        self.intervals.clear();
    }

    pub fn record(&mut self, start: Instant, end: Instant, submitted: Instant) {
        let Some(previous) = self.previous.replace(submitted) else { return };
        let ms = |later: Instant, earlier: Instant| later.saturating_duration_since(earlier).as_secs_f64() * 1000.;
        if self.intervals.len() == HISTORY {
            self.intervals.pop_front();
        }
        self.intervals.push_back(Interval {
            gap_ms: ms(submitted, previous),
            before_render_ms: ms(start, previous),
            render_ms: ms(end, start),
            after_render_ms: ms(submitted, end),
        });
    }

    pub fn summary(&self) -> serde_json::Value {
        let mut sorted: Vec<_> = self.intervals.iter().collect();
        sorted.sort_unstable_by(|a,b| a.gap_ms.total_cmp(&b.gap_ms));
        let count = sorted.len();
        serde_json::json!({
            "intervals": count,
            "p95GapMs": sorted.get((count * 95).div_ceil(100).saturating_sub(1)).map(|i| i.gap_ms),
            "over66_7ms": sorted.iter().filter(|i| i.gap_ms > 1000. / 15.).count(),
            "longest": sorted.last(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    #[test]
    fn intervals_use_submissions_and_exclude_discontinuities() {
        let mut pacing = Pacing::default();
        let time = Instant::now();
        let at = |ms| time + Duration::from_millis(ms);
        for n in 0..520 {
            pacing.record(at(n*33), at(n*33+5), at(n*33+7));
        }
        let summary = pacing.summary();
        assert_eq!(summary["intervals"], HISTORY);
        assert_eq!(summary["longest"]["beforeRenderMs"], 26.);
        assert_eq!(summary["p95GapMs"], 33.);
        pacing.restart();
        pacing.record(at(30000), at(30005), at(30007));
        assert!(pacing.summary()["longest"].is_null());
    }
}
