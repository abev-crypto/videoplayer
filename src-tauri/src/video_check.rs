use crate::{
    cancellation::Cancellation,
    processes::{arguments, Processes},
};
use serde::Serialize;
use std::{
    collections::VecDeque,
    ffi::OsString,
    io::{ErrorKind, Read},
    path::Path,
    sync::mpsc::{self, Receiver},
    time::{Duration, Instant},
};

const WIDTH: usize = 128;
const HEIGHT: usize = 72;
const TILE: usize = 8;
const COLUMNS: usize = WIDTH / TILE;
const ROWS: usize = HEIGHT / TILE;
const TILES: usize = COLUMNS * ROWS;
const FRAME_BYTES: usize = WIDTH * HEIGHT * 3;
const MAX_FINDINGS: usize = 500;
const CADENCE_CONTEXT: usize = 6;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    frames_scanned: usize,
    findings: Vec<Finding>,
    omitted: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Finding {
    frame: usize,
    time: f64,
    seek_time: f64,
    #[serde(flatten)]
    evidence: Evidence,
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Evidence {
    LongInterval {
        interval: f64,
        typical_interval: f64,
    },
    RepeatedFrame {
        repeats: usize,
    },
    PartialDropout {
        region: Region,
        end_time: f64,
    },
}

#[derive(Debug, PartialEq, Serialize)]
struct Region {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

pub fn scan(
    processes: &Processes,
    ffmpeg: &str,
    source: &Path,
    start_time: f64,
    token: &Cancellation,
    on_progress: impl FnMut(f64) + Send + 'static,
) -> Result<Report, String> {
    token.check()?;
    let revision = file_revision(source)?;
    let (send, receive) = mpsc::sync_channel(32);
    let report = processes
        .stream_with_diagnostics(
            ffmpeg,
            &scan_arguments(source),
            token,
            Box::new(move |line| {
                let Some(record) = line.strip_prefix(b"VTQC ") else {
                    return false;
                };
                let _ = send.send(parse_timestamp(record));
                true
            }),
            move |reader| analyze(reader, receive, start_time, on_progress),
        )
        .map_err(|error| {
            if error.missing {
                "FFmpeg is required to check video frames.".into()
            } else {
                format!("The video check could not finish.\n{}", error.message)
            }
        })?;
    token.check()?;
    if revision != file_revision(source)? {
        return Err("The video changed during the check. Run the check again.".into());
    }
    Ok(report)
}

fn file_revision(path: &Path) -> Result<(u64, Option<std::time::SystemTime>), String> {
    let metadata = path
        .metadata()
        .map_err(|error| format!("Could not read the source video.\n{error}"))?;
    if !metadata.is_file() {
        return Err("Choose a local video file to check.".into());
    }
    Ok((metadata.len(), metadata.modified().ok()))
}

fn scan_arguments(source: &Path) -> Vec<OsString> {
    let mut args = arguments(&[
        "-hide_banner",
        "-nostdin",
        "-nostats",
        "-loglevel",
        "error",
        "-xerror",
        "-copyts",
        "-filter_threads",
        "1",
        "-threads",
        "2",
        "-i",
    ]);
    args.push(source.as_os_str().into());
    // The stats record is written just before its raw frame. Passthrough keeps gaps
    // and repeated pictures from being normalized into a new frame rate.
    args.extend(arguments(&[
        "-map",
        "0:V:0",
        "-vf",
        &format!("scale={WIDTH}:{HEIGHT}:flags=area,format=rgb24"),
        "-fps_mode",
        "passthrough",
        "-enc_time_base",
        "filter",
        "-avoid_negative_ts",
        "disabled",
        "-c:v",
        "rawvideo",
        "-threads:v",
        "1",
        "-stats_mux_pre",
        "pipe:2",
        "-stats_mux_pre_fmt",
        "VTQC {n} {pts} {tb}",
        "-f",
        "rawvideo",
        "pipe:1",
    ]));
    args
}

fn parse_timestamp(record: &[u8]) -> Option<(usize, f64)> {
    let mut fields = std::str::from_utf8(record).ok()?.split_ascii_whitespace();
    let frame = fields.next()?.parse().ok()?;
    let pts = fields.next()?.parse::<i64>().ok()?;
    let (num, den) = fields.next()?.split_once('/')?;
    let num = num.parse::<u32>().ok()?;
    let den = den.parse::<u32>().ok()?;
    if num == 0 || den == 0 || pts == i64::MIN || pts == i64::MAX || fields.next().is_some() {
        return None;
    }
    Some((frame, pts as f64 * f64::from(num) / f64::from(den)))
}

#[derive(Clone, Copy)]
struct Stamp {
    frame: usize,
    time: f64,
}

fn analyze(
    reader: &mut dyn Read,
    timestamps: Receiver<Option<(usize, f64)>>,
    start_time: f64,
    mut progress: impl FnMut(f64),
) -> Result<Report, String> {
    let mut report = Report {
        frames_scanned: 0,
        findings: Vec::new(),
        omitted: 0,
    };
    let mut cadence = Cadence::default();
    let mut images: [Vec<u8>; 3] = std::array::from_fn(|_| vec![0; FRAME_BYTES]);
    let mut stamps = [Stamp { frame: 0, time: 0. }; 3];
    let mut preceding_difference = None;
    let mut repeated = Repetition::default();
    let mut last_progress = Instant::now();
    while read_frame(reader, &mut images[2])? {
        let frame = report.frames_scanned;
        let (index, pts) = timestamps
            .recv_timeout(Duration::from_secs(5))
            .ok()
            .flatten()
            .filter(|(index, _)| *index == frame)
            .ok_or("Could not match a video frame with its display timestamp.")?;
        let time = pts - start_time;
        let current = Stamp { frame: index, time };
        stamps[2] = current;
        if frame > 0 {
            let previous = stamps[1];
            cadence.observe(previous, current, &mut report);
            let difference = tile_differences(&images[1], &images[2]);
            repeated.observe(
                previous,
                current,
                &difference,
                preceding_difference.as_ref(),
                &mut report,
            );
            if let Some(entering) = &preceding_difference {
                if let Some(region) = partial_dropout(&images, entering, &difference) {
                    report.add(
                        previous,
                        stamps[0],
                        Evidence::PartialDropout {
                            region,
                            end_time: current.time.max(0.),
                        },
                    );
                }
            }
            preceding_difference = Some(difference);
        }
        images.rotate_left(1);
        stamps.rotate_left(1);
        report.frames_scanned += 1;
        if last_progress.elapsed() >= Duration::from_millis(250) {
            progress(time.max(0.));
            last_progress = Instant::now();
        }
    }
    if report.frames_scanned == 0 {
        return Err("No video frames were decoded.".into());
    }
    cadence.finish(&mut report);
    repeated.finish(stamps[1], false, &mut report);
    report
        .findings
        .sort_by(|a, b| a.time.total_cmp(&b.time).then(a.frame.cmp(&b.frame)));
    Ok(report)
}

fn read_frame(reader: &mut dyn Read, frame: &mut [u8]) -> Result<bool, String> {
    let mut filled = 0;
    while filled < frame.len() {
        match reader.read(&mut frame[filled..]) {
            Ok(0) if filled == 0 => return Ok(false),
            Ok(0) => return Err("A decoded video frame was incomplete.".into()),
            Ok(bytes) => filled += bytes,
            Err(error) if error.kind() == ErrorKind::Interrupted => continue,
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(true)
}

impl Report {
    fn add(&mut self, at: Stamp, seek: Stamp, evidence: Evidence) {
        if self.findings.len() == MAX_FINDINGS {
            self.omitted += 1;
        } else {
            self.findings.push(Finding {
                frame: at.frame,
                time: at.time.max(0.),
                seek_time: seek.time.max(0.),
                evidence,
            });
        }
    }
}

#[derive(Clone, Copy)]
struct Interval {
    previous: Stamp,
    next: Stamp,
}

impl Interval {
    fn duration(self) -> f64 {
        self.next.time - self.previous.time
    }
}

#[derive(Default)]
struct Cadence {
    past: VecDeque<Interval>,
    pending: VecDeque<Interval>,
}

impl Cadence {
    fn observe(&mut self, previous: Stamp, next: Stamp, report: &mut Report) {
        self.pending.push_back(Interval { previous, next });
        if self.pending.len() > CADENCE_CONTEXT {
            self.check_next(report);
        }
    }

    fn finish(&mut self, report: &mut Report) {
        while !self.pending.is_empty() {
            self.check_next(report);
        }
    }

    fn check_next(&mut self, report: &mut Report) {
        let Some(interval) = self.pending.pop_front() else {
            return;
        };
        let mut neighbors = [0.; CADENCE_CONTEXT * 2];
        let mut count = 0;
        for adjacent in self.past.iter().chain(&self.pending) {
            let duration = adjacent.duration();
            if duration > 0. {
                neighbors[count] = duration;
                count += 1;
            }
        }
        if count >= 3 {
            let samples = &mut neighbors[..count];
            samples.sort_unstable_by(f64::total_cmp);
            let typical = samples[count / 2];
            let tolerance = (typical * 0.12).max(0.0015);
            let agreement = samples
                .iter()
                .filter(|&&value| (value - typical).abs() <= tolerance)
                .count();
            if agreement * 5 >= count * 4 && interval.duration() >= typical * 1.65 {
                report.add(
                    Stamp {
                        time: interval.previous.time + typical,
                        ..interval.next
                    },
                    interval.previous,
                    Evidence::LongInterval {
                        interval: interval.duration(),
                        typical_interval: typical,
                    },
                );
            }
        }
        if self.past.len() == CADENCE_CONTEXT {
            self.past.pop_front();
        }
        self.past.push_back(interval);
    }
}

type Differences = [f32; TILES];

fn tile_differences(left: &[u8], right: &[u8]) -> Differences {
    let mut sums = [0_u32; TILES];
    for y in 0..HEIGHT {
        let row = y * WIDTH * 3;
        for x in 0..COLUMNS {
            let start = row + x * TILE * 3;
            let end = start + TILE * 3;
            sums[y / TILE * COLUMNS + x] += left[start..end]
                .iter()
                .zip(&right[start..end])
                .map(|(&a, &b)| u32::from(a.abs_diff(b)))
                .sum::<u32>();
        }
    }
    sums.map(|sum| sum as f32 / (TILE * TILE * 3) as f32)
}

fn looks_like_motion(tiles: &Differences) -> bool {
    let changed = tiles.iter().filter(|&&difference| difference >= 6.).count();
    changed > 0 && changed * 2 <= TILES
}

#[derive(Default)]
struct Repetition {
    active: Option<RepeatRun>,
}

struct RepeatRun {
    first: Stamp,
    seek: Stamp,
    motion_before: bool,
}

impl Repetition {
    fn observe(
        &mut self,
        previous: Stamp,
        current: Stamp,
        tiles: &Differences,
        entering: Option<&Differences>,
        report: &mut Report,
    ) {
        let nearly_identical = tiles.iter().all(|&difference| difference <= 2.)
            && tiles.iter().sum::<f32>() / TILES as f32 <= 0.65;
        if nearly_identical {
            self.active.get_or_insert_with(|| RepeatRun {
                first: current,
                seek: previous,
                motion_before: entering.is_some_and(looks_like_motion),
            });
        } else {
            self.finish(previous, looks_like_motion(tiles), report);
        }
    }

    fn finish(&mut self, last: Stamp, motion_after: bool, report: &mut Report) {
        let Some(run) = self.active.take() else {
            return;
        };
        let sustained = last.time - run.seek.time >= 0.2;
        if (run.motion_before && motion_after) || (sustained && (run.motion_before || motion_after))
        {
            report.add(
                run.first,
                run.seek,
                Evidence::RepeatedFrame {
                    repeats: last.frame - run.first.frame + 1,
                },
            );
        }
    }
}

fn partial_dropout(
    images: &[Vec<u8>; 3],
    entering: &Differences,
    leaving: &Differences,
) -> Option<Region> {
    let mut possible = entering
        .iter()
        .zip(leaving)
        .enumerate()
        .filter_map(|(tile, (&into, &out))| {
            let spike = into.min(out);
            (spike >= 16.).then_some((tile, spike))
        })
        .peekable();
    possible.peek()?;
    let neighbors = tile_differences(&images[0], &images[2]);
    let (mut left, mut top, mut right, mut bottom) = (COLUMNS, ROWS, 0, 0);
    for (tile, spike) in possible {
        if neighbors[tile] <= spike * 0.4 {
            let (x, y) = (tile % COLUMNS, tile / COLUMNS);
            left = left.min(x);
            top = top.min(y);
            right = right.max(x + 1);
            bottom = bottom.max(y + 1);
        }
    }
    if right <= left || (right - left) * (bottom - top) * 5 > TILES * 3 {
        return None;
    }
    Some(Region {
        x: left as f64 / COLUMNS as f64,
        y: top as f64 / ROWS as f64,
        width: (right - left) as f64 / COLUMNS as f64,
        height: (bottom - top) as f64 / ROWS as f64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_a_timing_gap_a_duplicate_and_a_local_dropout_at_their_source_positions() {
        let (send, receive) = mpsc::channel();
        let mut raw = Vec::new();
        let mut count = 0;
        for frame in 0..50 {
            if frame == 12 {
                continue;
            }
            send.send(Some((count, 3. + frame as f64 / 25.))).unwrap();
            count += 1;
            let mut pixels = vec![108; FRAME_BYTES];
            let left = 6 + (if frame == 22 { 21 } else { frame }) * 2;
            for y in 32..48 {
                let start = (y * WIDTH + left) * 3;
                pixels[start..start + 16 * 3].fill(232);
            }
            if frame == 32 {
                for y in 0..16 {
                    let start = (y * WIDTH + 80) * 3;
                    pixels[start..start + 16 * 3].fill(12);
                }
            }
            raw.extend(pixels);
        }
        drop(send);
        let report = analyze(&mut raw.as_slice(), receive, 3., |_| {}).unwrap();
        assert_eq!(report.frames_scanned, 49);
        assert_eq!(report.findings.len(), 3);
        for (finding, expected) in report.findings.iter().zip([0.48, 0.88, 1.28]) {
            assert!((finding.time - expected).abs() < 1e-8);
            assert!((finding.seek_time - (expected - 0.04)).abs() < 1e-8);
        }
        assert!(matches!(
            report.findings[0].evidence,
            Evidence::LongInterval { .. }
        ));
        assert!(matches!(
            report.findings[1].evidence,
            Evidence::RepeatedFrame { repeats: 1 }
        ));
        let Evidence::PartialDropout { region, end_time } = &report.findings[2].evidence else {
            panic!("missing dropout")
        };
        assert_eq!((region.x, region.y, region.width), (0.625, 0., 0.125));
        assert!((end_time - 1.32).abs() < 1e-8);
    }

    #[test]
    fn steady_variable_cadence_and_a_static_shot_do_not_create_candidates() {
        let (send, receive) = mpsc::channel();
        let mut time = 0.;
        for frame in 0..30 {
            send.send(Some((frame, time))).unwrap();
            time += if frame % 2 == 0 { 0.04 } else { 0.08 };
        }
        drop(send);
        let raw = vec![128; FRAME_BYTES * 30];
        let report = analyze(&mut raw.as_slice(), receive, 0., |_| {}).unwrap();
        assert!(report.findings.is_empty());
    }
}
