//! Cache/decoder limits, independent of transport commands and presentation.
use crate::performance::Preferences;
use std::path::Path;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct ForwardPolicy {
    pub threads: usize,
    pub packet_mib: usize,
    pub back_mib: usize,
    pub ahead_seconds: usize,
    pub recover_underruns: bool,
    pub reverse_mib: usize,
    pub reverse_packet_mib: usize,
    pub base_mib: usize,
    pub pool_mib: usize,
    pub reserved_mib: usize,
    pub queue_mib: usize,
    pub queue_frame_mib: usize,
    pub queue_frames: usize,
    queue_allowed: bool,
}
impl Default for ForwardPolicy {
    fn default() -> Self {
        Self { threads: 4, packet_mib: 32, back_mib: 0, ahead_seconds: 0, recover_underruns: false,
            reverse_mib: 512, reverse_packet_mib: 128, base_mib: 768, pool_mib: 3072,
            reserved_mib: 768, queue_mib: 0, queue_frame_mib: 0, queue_frames: 0, queue_allowed: false }
    }
}
impl ForwardPolicy {
    pub fn for_source(path: &Path, codec: &str, network: bool, preferences: &Preferences, parallelism: usize) -> Self {
        let mov = path.extension().and_then(|extension| extension.to_str()).is_some_and(|extension| extension.eq_ignore_ascii_case("mov"));
        let allocation = preferences.allocation();
        let base_mib = allocation.packet_mi_b + allocation.reverse_mi_b;
        let mut policy = Self {
            threads: if codec == "prores" { parallelism.clamp(1, 16) } else { 4 },
            ahead_seconds: if network { 2 } else if mov || codec == "prores" { 30 } else { 0 },
            recover_underruns: !network && codec == "prores" && preferences.mode == "auto",
            reverse_mib: allocation.reverse_mi_b,
            reverse_packet_mib: allocation.packet_mi_b / 2,
            base_mib, pool_mib: 4 * base_mib, reserved_mib: base_mib,
            queue_allowed: codec == "prores" && preferences.mode == "auto",
            ..Self::default()
        };
        if preferences.mode == "manual" {
            policy.ahead_seconds = preferences.ahead_seconds;
            if preferences.decoder_threads > 0 { policy.threads = preferences.decoder_threads; }
        }
        if policy.ahead_seconds > 0 {
            // Forward playback has no decoded reverse queue. Reuse that unused
            // reservation, rather than reserving extra memory in every slot.
            // mpv may donate unused forward capacity to history, within this sum.
            let packets = allocation.packet_mi_b + allocation.reverse_mi_b;
            policy.back_mib = packets / 3;
            policy.packet_mib = packets - policy.back_mib;
        } else {
            policy.packet_mib = if preferences.mode == "manual" { allocation.packet_mi_b }
                else { 32.min(allocation.packet_mi_b) };
        }
        policy
    }
    pub fn with_predecode(mut self, width: u32, height: u32) -> Self {
        if self.queue_allowed && width > 0 && height > 0 {
            // ProRes uses at most four 16-bit component planes. Reserve three
            // entire source frames, including mpv's allowed one-frame overshoot.
            let frame = (u128::from(width) * u128::from(height) * 8).div_ceil(1024 * 1024);
            if frame * 3 <= (self.base_mib / 2) as u128 {
                self.queue_frame_mib = frame as usize;
                self.queue_frames = 3;
                self.queue_mib = 3 * self.queue_frame_mib;
                let data = self.base_mib - self.queue_mib;
                self.reverse_mib = data * 2 / 3;
                self.reverse_packet_mib = (data - self.reverse_mib) / 2;
                if self.ahead_seconds > 0 {
                    self.back_mib = data / 3;
                    self.packet_mib = data - self.back_mib;
                }
            }
        }
        self
    }
    pub fn demand(&self) -> super::cache_budget::Demand {
        super::cache_budget::Demand { minimum_mib: self.base_mib,
            maximum_mib: if self.ahead_seconds > 0 { self.pool_mib } else { self.base_mib }, pool_mib: self.pool_mib }
    }
    pub fn with_reservation(mut self, reserved_mib: usize) -> Self {
        self.reserved_mib = reserved_mib.clamp(self.base_mib, self.demand().maximum_mib);
        if self.ahead_seconds > 0 {
            // Unconsumed forward packets cannot be reclaimed immediately by
            // lowering mpv's limit. Only lend reclaimable history capacity.
            self.back_mib = (self.base_mib - self.queue_mib) / 3 + self.reserved_mib - self.base_mib;
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn prores_queue_is_bounded_by_source_dimensions_and_the_existing_budget() {
        let p = Preferences::default();
        let base = ForwardPolicy::for_source(Path::new("clip.mov"), "prores", false, &p, 16);
        let queue = base.with_predecode(3840, 2160);
        assert_eq!(queue.queue_frames, 3);
        assert_eq!(queue.packet_mib + queue.back_mib + queue.queue_mib, queue.base_mib);
        assert!(queue.reverse_mib + 2 * queue.reverse_packet_mib + queue.queue_mib <= queue.base_mib);
        let borrowed = queue.with_reservation(queue.pool_mib);
        assert_eq!(borrowed.packet_mib, queue.packet_mib);
        assert_eq!(borrowed.back_mib + borrowed.packet_mib + borrowed.queue_mib, borrowed.pool_mib);
        assert_eq!(borrowed.with_reservation(queue.base_mib), queue);
        assert_eq!(base.with_predecode(u32::MAX, u32::MAX).queue_frames, 0);
        let small = Preferences { cache_mi_b: 512, ..p.clone() };
        assert_eq!(ForwardPolicy::for_source(Path::new("clip.mov"), "prores", false, &small, 16).with_predecode(3840,2160).queue_frames,0);
        for (codec,mode) in [("h264","auto"),("prores","manual")] {
            let p=Preferences{mode:mode.into(),..p.clone()};
            assert_eq!(ForwardPolicy::for_source(Path::new("clip.mov"),codec,false,&p,16).with_predecode(3840,2160).queue_frames,0);
        }
    }
    #[test]
    fn mov_keeps_seekable_history_without_exceeding_the_four_slot_budget() {
        for budget in [512, 4096, 8192, 16384] {
            let preferences = Preferences { cache_mi_b: budget, ..Default::default() };
            let allocation = preferences.allocation();
            for codec in ["prores", "h264"] {
                let policy = ForwardPolicy::for_source(Path::new("clip.MOV"), codec, false, &preferences, 32);
                assert_eq!(policy.ahead_seconds, 30);
                assert!(policy.back_mib > 0);
                assert_eq!(policy.packet_mib + policy.back_mib, allocation.packet_mi_b + allocation.reverse_mi_b);
                assert!(4 * (policy.packet_mib + policy.back_mib + allocation.sequence_mi_b) + allocation.thumbnail_mi_b <= budget);
                assert!(4 * (2 * policy.reverse_packet_mib + policy.reverse_mib + allocation.sequence_mi_b) + allocation.thumbnail_mi_b <= budget);
            }
        }
    }
    #[test]
    fn manual_zero_network_and_delivery_codecs_keep_their_intended_latency() {
        let mut preferences = Preferences::default();
        let mp4 = Path::new("clip.mp4");
        let ordinary = ForwardPolicy::for_source(mp4, "h264", false, &preferences, 32);
        assert!(!ordinary.recover_underruns);
        assert!(ForwardPolicy::for_source(Path::new("high-rate.mov"), "prores", false, &preferences, 8).recover_underruns);
        assert!(!ForwardPolicy::for_source(Path::new("remote.mov"), "prores", true, &preferences, 8).recover_underruns);
        assert_eq!(ordinary.ahead_seconds, 0);
        assert_eq!(ordinary.back_mib, 0);
        assert_eq!(ordinary.threads, 4);
        assert_eq!(ForwardPolicy::for_source(mp4, "prores", false, &preferences, 32).threads, 16);
        assert_eq!(ForwardPolicy::for_source(mp4, "prores", false, &preferences, 0).threads, 1);
        assert_eq!(ForwardPolicy::for_source(mp4, "h264", true, &preferences, 8).ahead_seconds, 2);
        preferences.mode = "manual".into(); preferences.ahead_seconds = 0; preferences.decoder_threads = 6;
        let manual = ForwardPolicy::for_source(Path::new("clip.mov"), "prores", false, &preferences, 32);
        assert!(!manual.recover_underruns);
        assert_eq!((manual.ahead_seconds, manual.back_mib, manual.threads), (0, 0, 6));
        preferences.ahead_seconds = 8;
        let manual = ForwardPolicy::for_source(mp4, "h264", false, &preferences, 32);
        assert_eq!(manual.ahead_seconds, 8); assert!(manual.back_mib > 0);
    }
}
