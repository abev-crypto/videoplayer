//! A seekable Shell stream is not necessarily backed by a usable Win32 path.
//! Materialize one indexed sync sample, rather than copying an entire MOV/MP4.
//! Codec descriptions (including color and pixel aspect) and rotation survive.
use std::io::{Read, Seek, SeekFrom};
use std::time::{Duration, Instant};

const HEADER_LIMIT: usize = 16 * 1024 * 1024;
const SAMPLE_LIMIT: usize = 32 * 1024 * 1024;
const READ_LIMIT: usize = 64 * 1024 * 1024;
const ATOM_LIMIT: usize = 4096;

fn invalid() -> String {
    "The MOV stream has unsupported or invalid sample tables.".into()
}
fn u32_at(data: &[u8], offset: usize) -> Result<u32, String> {
    Ok(u32::from_be_bytes(
        data.get(offset..offset.checked_add(4).ok_or_else(invalid)?)
            .ok_or_else(invalid)?
            .try_into()
            .unwrap(),
    ))
}
fn u64_at(data: &[u8], offset: usize) -> Result<u64, String> {
    Ok(u64::from_be_bytes(
        data.get(offset..offset.checked_add(8).ok_or_else(invalid)?)
            .ok_or_else(invalid)?
            .try_into()
            .unwrap(),
    ))
}
#[derive(Clone, Copy)]
struct Atom<'a> {
    kind: [u8; 4],
    full: &'a [u8],
    payload: &'a [u8],
}
fn atoms(mut data: &[u8]) -> Result<Vec<Atom<'_>>, String> {
    let mut result = Vec::new();
    while !data.is_empty() {
        if result.len() >= ATOM_LIMIT || data.len() < 8 {
            return Err(invalid());
        }
        let size = u32_at(data, 0)?;
        let header = if size == 1 { 16 } else { 8 };
        let length = match size {
            0 => data.len() as u64,
            1 => u64_at(data, 8)?,
            _ => u64::from(size),
        };
        let length = usize::try_from(length).map_err(|_| invalid())?;
        if length < header || length > data.len() {
            return Err(invalid());
        }
        result.push(Atom {
            kind: data[4..8].try_into().unwrap(),
            full: &data[..length],
            payload: &data[header..length],
        });
        data = &data[length..];
    }
    Ok(result)
}
fn find<'a>(data: &'a [u8], kind: &[u8; 4]) -> Result<Atom<'a>, String> {
    atoms(data)?
        .into_iter()
        .find(|atom| &atom.kind == kind)
        .ok_or_else(invalid)
}
fn table(data: &[u8], width: usize) -> Result<&[u8], String> {
    if data.first() != Some(&0) {
        return Err(invalid());
    }
    let count = usize::try_from(u32_at(data, 4)?).map_err(|_| invalid())?;
    let length = count.checked_mul(width).ok_or_else(invalid)?;
    data.get(8..8usize.checked_add(length).ok_or_else(invalid)?)
        .ok_or_else(invalid)
}
fn atom(kind: &[u8; 4], payload: &[u8]) -> Vec<u8> {
    let mut result = Vec::with_capacity(payload.len() + 8);
    result.extend_from_slice(&((payload.len() + 8) as u32).to_be_bytes());
    result.extend_from_slice(kind);
    result.extend_from_slice(payload);
    result
}
fn full_table(kind: &[u8; 4], fields: &[u32]) -> Vec<u8> {
    let mut payload = vec![0; 4];
    for field in fields {
        payload.extend_from_slice(&field.to_be_bytes());
    }
    atom(kind, &payload)
}
fn container(kind: &[u8; 4], contents: &[&[u8]]) -> Vec<u8> {
    atom(kind, &contents.concat())
}

struct Reader<'a, R> {
    input: &'a mut R,
    length: u64,
    bytes: usize,
    began: Instant,
}
impl<R: Read + Seek> Reader<'_, R> {
    fn read(&mut self, offset: u64, length: usize) -> Result<Vec<u8>, String> {
        self.bytes = self.bytes.checked_add(length).ok_or_else(invalid)?;
        if self.bytes > READ_LIMIT
            || self.began.elapsed() > Duration::from_secs(4)
            || offset
                .checked_add(length as u64)
                .is_none_or(|end| end > self.length)
        {
            return Err("MOV thumbnail stream exceeds its read budget.".into());
        }
        self.input
            .seek(SeekFrom::Start(offset))
            .map_err(|error| error.to_string())?;
        let mut bytes = vec![0; length];
        let mut filled = 0;
        while filled < bytes.len() {
            if self.began.elapsed() > Duration::from_secs(4) {
                return Err("MOV thumbnail stream exceeds its read deadline.".into());
            }
            let count = self
                .input
                .read(&mut bytes[filled..])
                .map_err(|error| error.to_string())?;
            if count == 0 {
                return Err("MOV thumbnail stream ended before its declared data.".into());
            }
            filled += count;
        }
        Ok(bytes)
    }
}
struct Sample {
    offset: u64,
    size: usize,
    description: u32,
    duration: u32,
}
fn indexed_sample(stbl: &[u8]) -> Result<Sample, String> {
    let sizes = find(stbl, b"stsz")?;
    if sizes.payload.first() != Some(&0) {
        return Err(invalid());
    }
    let fixed = u32_at(sizes.payload, 4)?;
    let count = u32_at(sizes.payload, 8)?;
    if count == 0 {
        return Err(invalid());
    }
    if fixed == 0 && (count as u64) * 4 + 12 > sizes.payload.len() as u64 {
        return Err(invalid());
    }
    let size = |index: u32| -> Result<u32, String> {
        if index >= count {
            return Err(invalid());
        }
        if fixed != 0 {
            Ok(fixed)
        } else {
            u32_at(sizes.payload, 12 + index as usize * 4)
        }
    };
    let sync = atoms(stbl)?.into_iter().find(|atom| atom.kind == *b"stss");
    let index = if let Some(sync) = sync {
        let entries = table(sync.payload, 4)?;
        if entries.is_empty() {
            return Err(invalid());
        }
        u32_at(entries, 0)?.checked_sub(1).ok_or_else(invalid)?
    } else {
        0
    };
    let sample_size = size(index)? as usize;
    if sample_size == 0 || sample_size > SAMPLE_LIMIT {
        return Err("The MOV sync sample exceeds the thumbnail budget.".into());
    }
    let offsets = atoms(stbl)?
        .into_iter()
        .find(|atom| atom.kind == *b"co64" || atom.kind == *b"stco")
        .ok_or_else(invalid)?;
    let width = if offsets.kind == *b"co64" { 8 } else { 4 };
    let chunks = table(offsets.payload, width)?;
    let mapping = table(find(stbl, b"stsc")?.payload, 12)?;
    if chunks.is_empty() || mapping.is_empty() || u32_at(mapping, 0)? != 1 {
        return Err(invalid());
    }
    let mut prior = 0;
    for row in mapping.chunks_exact(12) {
        let first = u32_at(row, 0)?;
        if first <= prior || u32_at(row, 4)? == 0 || u32_at(row, 8)? == 0 {
            return Err(invalid());
        }
        prior = first;
    }
    let mut ordinal = 0u32;
    let mut row = 0;
    let mut selected = None;
    for (chunk, bytes) in chunks.chunks_exact(width).enumerate() {
        while row + 12 < mapping.len() && u32_at(mapping, row + 12)? <= chunk as u32 + 1 {
            row += 12;
        }
        let per_chunk = u32_at(mapping, row + 4)?;
        let end = ordinal.checked_add(per_chunk).ok_or_else(invalid)?;
        if end > count {
            return Err(invalid());
        }
        if index < end {
            let mut offset = if width == 8 {
                u64_at(bytes, 0)?
            } else {
                u64::from(u32_at(bytes, 0)?)
            };
            if fixed != 0 {
                let skipped = u64::from(index - ordinal)
                    .checked_mul(u64::from(fixed))
                    .ok_or_else(invalid)?;
                offset = offset.checked_add(skipped).ok_or_else(invalid)?;
            } else {
                // Variable-size iteration is bounded by the actual, already
                // validated stsz bytes, never an untrusted declared count.
                for previous in ordinal..index {
                    offset = offset
                        .checked_add(u64::from(size(previous)?))
                        .ok_or_else(invalid)?;
                }
            }
            selected = Some((offset, u32_at(mapping, row + 8)?));
            break;
        }
        ordinal = end;
    }
    let (offset, description) = selected.ok_or_else(invalid)?;
    let timing = table(find(stbl, b"stts")?.payload, 8)?;
    let mut remaining = index;
    for row in timing.chunks_exact(8) {
        let samples = u32_at(row, 0)?;
        let duration = u32_at(row, 4)?;
        if samples == 0 || duration == 0 {
            return Err(invalid());
        }
        if remaining < samples {
            return Ok(Sample {
                offset,
                size: sample_size,
                description,
                duration,
            });
        }
        remaining -= samples;
    }
    Err(invalid())
}
fn timescale(header: Atom<'_>) -> Result<u32, String> {
    let offset = match header.payload.first() {
        Some(0) => 12,
        Some(1) => 20,
        _ => return Err(invalid()),
    };
    u32_at(header.payload, offset)
        .and_then(|value| if value > 0 { Ok(value) } else { Err(invalid()) })
}
fn duration(header: Atom<'_>, value: u64, track: bool) -> Result<Vec<u8>, String> {
    let mut bytes = header.payload.to_vec();
    let version = *bytes.first().ok_or_else(invalid)?;
    let offset = match (track, version) {
        (false, 0) => 16,
        (false, 1) => 24,
        (true, 0) => 20,
        (true, 1) => 28,
        _ => return Err(invalid()),
    };
    if version == 0 {
        let value = u32::try_from(value).map_err(|_| invalid())?;
        bytes
            .get_mut(offset..offset + 4)
            .ok_or_else(invalid)?
            .copy_from_slice(&value.to_be_bytes());
    } else {
        bytes
            .get_mut(offset..offset + 8)
            .ok_or_else(invalid)?
            .copy_from_slice(&value.to_be_bytes());
    }
    Ok(atom(&header.kind, &bytes))
}

/// Builds a standalone one-frame MOV from bounded indexed reads. Unsupported
/// fragmented/encrypted files return an error; callers may use their old small-
/// stream fallback, but must never turn this into an unbounded source copy.
pub fn excerpt(input: &mut (impl Read + Seek), length: u64) -> Result<Vec<u8>, String> {
    let mut reader = Reader {
        input,
        length,
        bytes: 0,
        began: Instant::now(),
    };
    let mut offset = 0;
    let mut moov = None;
    let mut media = Vec::new();
    for _ in 0..ATOM_LIMIT {
        if offset == length {
            break;
        }
        let header = reader.read(offset, 8)?;
        let size = u32_at(&header, 0)?;
        let header_size = if size == 1 { 16u64 } else { 8 };
        let size = match size {
            0 => length - offset,
            1 => u64_at(&reader.read(offset + 8, 8)?, 0)?,
            _ => u64::from(size),
        };
        let end = offset
            .checked_add(size)
            .filter(|end| *end <= length)
            .ok_or_else(invalid)?;
        if size < header_size {
            return Err(invalid());
        }
        match &header[4..8] {
            b"moov" => {
                let size = usize::try_from(size).map_err(|_| invalid())?;
                if moov.is_some() || size > HEADER_LIMIT {
                    return Err("MOV thumbnail metadata exceeds its budget.".into());
                }
                moov = Some(reader.read(offset, size)?);
            }
            b"mdat" => media.push((offset + header_size, end)),
            b"moof" => return Err("Fragmented MOV streams use the bounded file fallback.".into()),
            b"ftyp" | b"wide" | b"free" | b"skip" | b"uuid" => {}
            // ISO-BMFF readers must ignore unknown top-level atoms. Their
            // ranges still share the same bounds and atom-count budget.
            _ => {}
        }
        offset = end;
    }
    if offset != length {
        return Err(invalid());
    }
    let moov = moov.ok_or_else(invalid)?;
    let movie = atoms(&moov)?.into_iter().next().ok_or_else(invalid)?;
    let movie_header = find(movie.payload, b"mvhd")?;
    let movie_scale = timescale(movie_header)?;
    for track in atoms(movie.payload)?
        .into_iter()
        .filter(|atom| atom.kind == *b"trak")
    {
        let mdia = find(track.payload, b"mdia")?;
        let handler = find(mdia.payload, b"hdlr")?;
        if handler.payload.get(8..12) != Some(b"vide") {
            continue;
        }
        let stbl = find(find(mdia.payload, b"minf")?.payload, b"stbl")?;
        let sample = indexed_sample(stbl.payload)?;
        let end = sample
            .offset
            .checked_add(sample.size as u64)
            .ok_or_else(invalid)?;
        if !media
            .iter()
            .any(|(start, stop)| sample.offset >= *start && end <= *stop)
        {
            return Err(invalid());
        }
        let descriptions = find(stbl.payload, b"stsd")?;
        if descriptions.payload.first() != Some(&0) {
            return Err(invalid());
        }
        let entries = atoms(descriptions.payload.get(8..).ok_or_else(invalid)?)?;
        if entries.len() != u32_at(descriptions.payload, 4)? as usize {
            return Err(invalid());
        }
        let description = entries
            .get(sample.description.checked_sub(1).ok_or_else(invalid)? as usize)
            .ok_or_else(invalid)?;
        if description.kind == *b"encv" {
            return Err("Encrypted MOV thumbnails are unsupported.".into());
        }
        let mut entry = description.full.to_vec();
        let reference = description.full.len() - description.payload.len() + 6;
        entry
            .get_mut(reference..reference + 2)
            .ok_or_else(invalid)?
            .copy_from_slice(&1u16.to_be_bytes());
        let mut stsd_data = vec![0; 4];
        stsd_data.extend_from_slice(&1u32.to_be_bytes());
        stsd_data.extend_from_slice(&entry);
        let stsd = atom(b"stsd", &stsd_data);
        let stts = full_table(b"stts", &[1, 1, sample.duration]);
        let stsc = full_table(b"stsc", &[1, 1, 1, 1]);
        let stsz = full_table(b"stsz", &[sample.size as u32, 1]);
        let mdhd = find(mdia.payload, b"mdhd")?;
        let scale = timescale(mdhd)?;
        let ticks = (u64::from(sample.duration) * u64::from(movie_scale) / u64::from(scale)).max(1);
        let mvhd = duration(movie_header, ticks, false)?;
        let tkhd = duration(find(track.payload, b"tkhd")?, ticks, true)?;
        let mdhd = duration(mdhd, u64::from(sample.duration), false)?;
        let data_reference = full_table(b"url ", &[]); // Self-contained data source; no external URLs.
        let mut data_reference = data_reference;
        data_reference[11] = 1;
        let mut dref_data = vec![0; 4];
        dref_data.extend_from_slice(&1u32.to_be_bytes());
        dref_data.extend_from_slice(&data_reference);
        let dref = atom(b"dref", &dref_data);
        let dinf = container(b"dinf", &[&dref]);
        let vmhd = atom(b"vmhd", &[0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
        let build = |sample_offset| {
            let stco = full_table(b"stco", &[1, sample_offset]);
            let stbl = container(b"stbl", &[&stsd, &stts, &stsc, &stsz, &stco]);
            let minf = container(b"minf", &[&vmhd, &dinf, &stbl]);
            let mdia = container(b"mdia", &[&mdhd, handler.full, &minf]);
            let trak = container(b"trak", &[&tkhd, &mdia]);
            container(b"moov", &[&mvhd, &trak])
        };
        let ftyp = atom(b"ftyp", b"qt  \0\0\0\0qt  ");
        let metadata = build(0);
        let sample_offset =
            u32::try_from(ftyp.len() + metadata.len() + 8).map_err(|_| invalid())?;
        let metadata = build(sample_offset);
        let packet = reader.read(sample.offset, sample.size)?;
        return Ok([ftyp, metadata, atom(b"mdat", &packet)].concat());
    }
    Err("The MOV stream contains no video track.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    fn headers(kind: &[u8; 4], scale: u32) -> Vec<u8> {
        let mut payload = vec![0; if kind == b"tkhd" { 84 } else { 100 }];
        payload[12..16].copy_from_slice(&scale.to_be_bytes());
        atom(kind, &payload)
    }
    fn movie(stbl: &[u8]) -> Vec<u8> {
        let mvhd = headers(b"mvhd", 1000);
        let tkhd = headers(b"tkhd", 1);
        let mdhd = headers(b"mdhd", 30);
        let mut handler = vec![0; 24];
        handler[8..12].copy_from_slice(b"vide");
        let handler = atom(b"hdlr", &handler);
        let stbl = atom(b"stbl", stbl);
        let minf = container(b"minf", &[&stbl]);
        let mdia = container(b"mdia", &[&mdhd, &handler, &minf]);
        let trak = container(b"trak", &[&tkhd, &mdia]);
        container(b"moov", &[&mvhd, &trak])
    }
    fn description(kind: &[u8; 4]) -> Vec<u8> {
        let mut entry = vec![0; 78];
        entry[6..8].copy_from_slice(&2u16.to_be_bytes());
        entry.extend_from_slice(&atom(b"colr", b"retained-color"));
        entry.extend_from_slice(&atom(b"pasp", &[0, 0, 0, 4, 0, 0, 0, 3]));
        let entry = atom(kind, &entry);
        let mut payload = vec![0; 4];
        payload.extend_from_slice(&1u32.to_be_bytes());
        payload.extend_from_slice(&entry);
        atom(b"stsd", &payload)
    }
    fn tables(offset: u64, wide: bool, sync: u32, codec: &[u8; 4]) -> Vec<u8> {
        let stsd = description(codec);
        let stts = full_table(b"stts", &[1, 3, 1]);
        let stsc = full_table(b"stsc", &[1, 1, 3, 1]);
        let stsz = full_table(b"stsz", &[0, 3, 4, 5, 6]);
        let stss = full_table(b"stss", &[1, sync]);
        let offsets = if wide {
            let mut data = vec![0; 4];
            data.extend_from_slice(&1u32.to_be_bytes());
            data.extend_from_slice(&offset.to_be_bytes());
            atom(b"co64", &data)
        } else {
            full_table(b"stco", &[1, offset as u32])
        };
        [&stsd[..], &stts, &stsc, &stsz, &stss, &offsets].concat()
    }
    fn source(sync: u32, codec: &[u8; 4]) -> Vec<u8> {
        let ftyp = atom(b"ftyp", b"qt  \0\0\0\0qt  ");
        let mdat = atom(b"mdat", b"111122222333333");
        let movie = movie(&tables((ftyp.len() + 8) as u64, false, sync, codec));
        [ftyp, mdat, movie].concat()
    }
    #[test]
    fn selects_an_indexed_sync_sample_preserves_descriptions_and_rewrites_offsets() {
        let bytes = source(2, b"avc1");
        let result = excerpt(&mut Cursor::new(&bytes), bytes.len() as u64).unwrap();
        let boxes = atoms(&result).unwrap();
        let packet = boxes.iter().find(|item| item.kind == *b"mdat").unwrap();
        assert_eq!(packet.payload, b"22222");
        assert!(result
            .windows(b"retained-color".len())
            .any(|bytes| bytes == b"retained-color"));
        let movie = find(&result, b"moov").unwrap();
        let trak = find(movie.payload, b"trak").unwrap();
        let mdia = find(trak.payload, b"mdia").unwrap();
        let stbl = find(find(mdia.payload, b"minf").unwrap().payload, b"stbl").unwrap();
        let description = find(stbl.payload, b"stsd").unwrap();
        assert_eq!(&description.payload[22..24], &[0, 1]);
        assert_eq!(
            u32_at(find(stbl.payload, b"stsz").unwrap().payload, 4).unwrap(),
            5
        );
        let location = u32_at(find(stbl.payload, b"stco").unwrap().payload, 8).unwrap() as usize;
        assert_eq!(&result[location..location + 5], b"22222");
        assert_eq!(
            u32_at(find(movie.payload, b"mvhd").unwrap().payload, 16).unwrap(),
            33
        );
        assert_eq!(
            u32_at(find(mdia.payload, b"mdhd").unwrap().payload, 16).unwrap(),
            1
        );
    }
    struct Sparse {
        length: u64,
        position: u64,
        bytes: usize,
        reads: Vec<u64>,
        parts: Vec<(u64, Vec<u8>)>,
    }
    impl Read for Sparse {
        fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
            let count = buffer
                .len()
                .min(self.length.saturating_sub(self.position) as usize);
            buffer[..count].fill(0);
            self.reads.push(self.position);
            self.bytes += count;
            for (start, bytes) in &self.parts {
                let end = *start + bytes.len() as u64;
                let a = self.position.max(*start);
                let b = (self.position + count as u64).min(end);
                if a < b {
                    buffer[(a - self.position) as usize..(b - self.position) as usize]
                        .copy_from_slice(&bytes[(a - start) as usize..(b - start) as usize]);
                }
            }
            self.position += count as u64;
            Ok(count)
        }
    }
    impl Seek for Sparse {
        fn seek(&mut self, position: SeekFrom) -> std::io::Result<u64> {
            self.position = match position {
                SeekFrom::Start(value) => value,
                SeekFrom::Current(value) => self.position.checked_add_signed(value).unwrap(),
                SeekFrom::End(value) => self.length.checked_add_signed(value).unwrap(),
            };
            Ok(self.position)
        }
    }
    #[test]
    fn co64_and_extended_atoms_seek_above_four_gib_without_copying_the_mdat() {
        let ftyp = atom(b"ftyp", b"qt  \0\0\0\0qt  ");
        let packet = 5 * 1024 * 1024 * 1024u64;
        let movie_offset = packet + 4096;
        let mut header = 1u32.to_be_bytes().to_vec();
        header.extend_from_slice(b"mdat");
        header.extend_from_slice(&(movie_offset - ftyp.len() as u64).to_be_bytes());
        let movie = movie(&tables(packet, true, 2, b"ap4h"));
        let length = movie_offset + movie.len() as u64;
        let mut reader = Sparse {
            length,
            position: 0,
            bytes: 0,
            reads: vec![],
            parts: vec![
                (0, ftyp.clone()),
                (ftyp.len() as u64, header),
                (packet, b"111122222333333".to_vec()),
                (movie_offset, movie),
            ],
        };
        let result = excerpt(&mut reader, length).unwrap();
        assert_eq!(find(&result, b"mdat").unwrap().payload, b"22222");
        assert!(reader.reads.contains(&(packet + 4)));
        assert!(
            reader.bytes < 8192,
            "Only metadata and one sample may be read: {}",
            reader.bytes
        );
    }
    #[test]
    fn later_chunk_mapping_uses_its_sample_description_and_exact_sample_offset() {
        let ftyp = atom(b"ftyp", b"qt  \0\0\0\0qt  ");
        let start = ftyp.len() as u32 + 8;
        let mut descriptions = vec![0; 4];
        descriptions.extend_from_slice(&2u32.to_be_bytes());
        for kind in [b"avc1", b"ap4h"] {
            descriptions.extend_from_slice(
                &find(description(kind).as_slice(), b"stsd").unwrap().payload[8..],
            );
        }
        let stsd = atom(b"stsd", &descriptions);
        let stts = full_table(b"stts", &[1, 3, 1]);
        let stsc = full_table(b"stsc", &[2, 1, 1, 1, 2, 2, 2]);
        let stsz = full_table(b"stsz", &[0, 3, 4, 5, 6]);
        let stss = full_table(b"stss", &[1, 3]);
        let stco = full_table(b"stco", &[2, start, start + 4]);
        let metadata = movie(&[&stsd[..], &stts, &stsc, &stsz, &stss, &stco].concat());
        let bytes = [ftyp, atom(b"mdat", b"111122222333333"), metadata].concat();
        let result = excerpt(&mut Cursor::new(&bytes), bytes.len() as u64).unwrap();
        assert_eq!(find(&result, b"mdat").unwrap().payload, b"333333");
        assert!(result.windows(4).any(|bytes| bytes == b"ap4h"));
        assert!(!result.windows(4).any(|bytes| bytes == b"avc1"));
    }
    #[test]
    fn oversized_metadata_is_rejected_before_materialization() {
        let length = (HEADER_LIMIT + 1) as u64;
        let mut header = (length as u32).to_be_bytes().to_vec();
        header.extend_from_slice(b"moov");
        let mut reader = Sparse {
            length,
            position: 0,
            bytes: 0,
            reads: vec![],
            parts: vec![(0, header)],
        };
        assert!(excerpt(&mut reader, length).is_err());
        assert_eq!(reader.bytes, 8);
    }
    #[test]
    fn fixed_sample_counts_use_constant_time_checked_offsets() {
        let stsz = full_table(b"stsz", &[1, u32::MAX]);
        let stss = full_table(b"stss", &[1, u32::MAX]);
        let stsc = full_table(b"stsc", &[1, 1, u32::MAX, 1]);
        let stco = full_table(b"stco", &[1, 64]);
        let stts = full_table(b"stts", &[1, u32::MAX, 1]);
        let sample = indexed_sample(&[&stsz[..], &stss, &stsc, &stco, &stts].concat()).unwrap();
        assert_eq!(sample.offset, 64 + u64::from(u32::MAX) - 1);
        assert_eq!(sample.size, 1);
    }
    #[test]
    fn rejects_bad_sync_samples_encryption_ranges_and_overflowing_atoms() {
        for bytes in [source(0, b"avc1"), source(4, b"avc1"), source(1, b"encv")] {
            assert!(excerpt(&mut Cursor::new(&bytes), bytes.len() as u64).is_err());
        }
        let mut bytes = source(1, b"avc1");
        let offset = bytes.windows(4).position(|value| value == b"stco").unwrap() + 12;
        bytes[offset..offset + 4].copy_from_slice(&u32::MAX.to_be_bytes());
        assert!(excerpt(&mut Cursor::new(&bytes), bytes.len() as u64).is_err());
        let bytes = [
            1u32.to_be_bytes().as_slice(),
            b"mdat",
            u64::MAX.to_be_bytes().as_slice(),
        ]
        .concat();
        assert!(excerpt(&mut Cursor::new(&bytes), bytes.len() as u64).is_err());
        let bytes = atom(b"moof", b"");
        assert!(excerpt(&mut Cursor::new(&bytes), bytes.len() as u64).is_err());
    }
    #[test]
    fn rejects_truncated_tables_zero_chunk_sizes_and_sample_budget_before_packet_reads() {
        for (kind, adjustment) in [(b"stsz", 8usize), (b"stsc", 12usize), (b"stsz", 4usize)] {
            let mut bytes = source(1, b"avc1");
            let position =
                bytes.windows(4).position(|value| value == kind).unwrap() + 4 + adjustment;
            let value = if adjustment == 12 { 0 } else { u32::MAX };
            bytes[position..position + 4].copy_from_slice(&value.to_be_bytes());
            assert!(excerpt(&mut Cursor::new(&bytes), bytes.len() as u64).is_err());
        }
    }
}
