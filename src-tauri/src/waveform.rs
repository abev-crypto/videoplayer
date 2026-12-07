use crate::{
    processes::{arguments, Processes},
    reviews::atomic_write,
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

const SAMPLE_RATE: usize = 8_000;
const MAX_BINS: usize = 1_200;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Waveform {
    pub duration: f64,
    pub peaks: Vec<f32>,
}

#[derive(Serialize, Deserialize)]
struct Cache {
    version: u8,
    waveform: Waveform,
}

pub struct Waveforms {
    directory: PathBuf,
    generation: Mutex<()>,
}

impl Waveforms {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            generation: Mutex::new(()),
        }
    }

    pub fn get(
        &self,
        processes: &Processes,
        ffmpeg: &str,
        source: &Path,
        fingerprint: &str,
        duration: f64,
        has_audio: bool,
    ) -> Result<Waveform, String> {
        if !duration.is_finite() || duration < 0.0 {
            return Err("The waveform duration is invalid.".into());
        }
        let _generation = self
            .generation
            .lock()
            .map_err(|_| "Could not access waveform generation.")?;
        let path = self.directory.join(format!("{fingerprint}.json"));
        let cached = fs::metadata(&path)
            .ok()
            .filter(|metadata| metadata.len() <= 64_000)
            .and_then(|_| fs::read(&path).ok());
        if let Some(bytes) = cached {
            if bytes.len() <= 64_000 {
                if let Ok(cache) = serde_json::from_slice::<Cache>(&bytes) {
                    let waveform = cache.waveform;
                    if cache.version == 1
                        && (waveform.duration - duration).abs() < 0.05
                        && waveform.peaks.len() <= MAX_BINS
                        && waveform
                            .peaks
                            .iter()
                            .all(|peak| peak.is_finite() && (0.0..=1.0).contains(peak))
                    {
                        return Ok(waveform);
                    }
                }
            }
        }
        let waveform = if !has_audio || duration <= 0.0 {
            Waveform {
                duration,
                peaks: Vec::new(),
            }
        } else {
            let mut args = arguments(&["-hide_banner", "-loglevel", "error", "-nostdin", "-i"]);
            args.push(source.as_os_str().into());
            args.extend(arguments(&[
                "-map",
                "0:a:0",
                "-vn",
                "-t",
                &format!("{duration:.9}"),
                "-ac",
                "1",
                "-af",
                "aresample=8000:first_pts=0",
                "-ar",
                "8000",
                "-f",
                "f32le",
                "-",
            ]));
            processes
                .stream(ffmpeg, &args, Duration::ZERO, move |reader| {
                    let mut builder = Peaks::new(duration);
                    let mut buffer = [0u8; 8_192];
                    loop {
                        let length = reader
                            .read(&mut buffer)
                            .map_err(|error| error.to_string())?;
                        if length == 0 {
                            break;
                        }
                        builder.push(&buffer[..length]);
                    }
                    Ok(builder.finish())
                })
                .map_err(|error| {
                    if error.missing {
                        "FFmpeg is required to generate audio waveforms.".into()
                    } else {
                        format!("Could not generate the waveform.\n{}", error.message)
                    }
                })?
        };
        let bytes = serde_json::to_vec(&Cache {
            version: 1,
            waveform: waveform.clone(),
        })
        .map_err(|error| error.to_string())?;
        atomic_write(&path, &bytes)?;
        Ok(waveform)
    }
}

struct Peaks {
    duration: f64,
    peaks: Vec<f32>,
    sample: u64,
    pending: [u8; 4],
    pending_length: usize,
}

impl Peaks {
    fn new(duration: f64) -> Self {
        let bins = ((duration * SAMPLE_RATE as f64).ceil() as usize).clamp(1, MAX_BINS);
        Self {
            duration,
            peaks: vec![0.0; bins],
            sample: 0,
            pending: [0; 4],
            pending_length: 0,
        }
    }
    fn push(&mut self, bytes: &[u8]) {
        for byte in bytes {
            self.pending[self.pending_length] = *byte;
            self.pending_length += 1;
            if self.pending_length == 4 {
                let value = f32::from_le_bytes(self.pending);
                let index = ((self.sample as f64 / (self.duration * SAMPLE_RATE as f64))
                    * self.peaks.len() as f64) as usize;
                if let Some(peak) = self.peaks.get_mut(index) {
                    if value.is_finite() {
                        *peak = peak.max(value.abs().min(1.0));
                    }
                }
                self.sample += 1;
                self.pending_length = 0;
            }
        }
    }
    fn finish(mut self) -> Waveform {
        let maximum = self.peaks.iter().copied().fold(0.0f32, f32::max);
        if maximum > 0.0 {
            for peak in &mut self.peaks {
                *peak /= maximum;
            }
        }
        Waveform {
            duration: self.duration,
            peaks: self.peaks,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::Fixture;

    #[test]
    fn pcm_stream_chunks_need_not_align_to_sample_boundaries() {
        let mut builder = Peaks::new(2.0 / SAMPLE_RATE as f64);
        let bytes = [0.0f32.to_le_bytes(), 0.5f32.to_le_bytes()].concat();
        builder.push(&bytes[..1]);
        builder.push(&bytes[1..7]);
        builder.push(&bytes[7..]);
        assert_eq!(builder.finish().peaks, vec![0.0, 1.0]);
    }

    #[test]
    fn streams_real_audio_into_bounded_cached_peaks_and_handles_silent_media() {
        let Some(fixture) = Fixture::new() else {
            return;
        };
        let source = fixture.path("audio.wav");
        let mut args = arguments(&[
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=0.5",
            "-af",
            "afade=t=in:d=0.25",
        ]);
        args.push(source.as_os_str().into());
        fixture.ffmpeg(args);
        let store = Waveforms::new(fixture.path("waveforms"));
        let waveform = store
            .get(
                &fixture.state.processes,
                &fixture.state.ffmpeg,
                &source,
                "abc123",
                0.5,
                true,
            )
            .unwrap();
        assert!(!waveform.peaks.is_empty() && waveform.peaks.len() <= MAX_BINS);
        assert!(waveform
            .peaks
            .iter()
            .all(|peak| peak.is_finite() && (0.0..=1.0).contains(peak)));
        assert!(
            waveform.peaks[waveform.peaks.len() / 5] < waveform.peaks[waveform.peaks.len() * 4 / 5]
        );
        assert_eq!(
            store
                .get(
                    &fixture.state.processes,
                    "missing-ffmpeg",
                    &source,
                    "abc123",
                    0.5,
                    true
                )
                .unwrap()
                .peaks,
            waveform.peaks
        );
        let no_audio = store
            .get(
                &fixture.state.processes,
                "missing-ffmpeg",
                &source,
                "deadbeef",
                0.5,
                false,
            )
            .unwrap();
        assert!(no_audio.peaks.is_empty());
    }
}
