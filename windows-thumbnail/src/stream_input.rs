//! Keep COM reads on the caller's apartment while the pure MOV reader seeks.
use std::io::{self, Read, Seek, SeekFrom};
use windows::Win32::System::Com::{IStream, STREAM_SEEK_CUR, STREAM_SEEK_END, STREAM_SEEK_SET};

pub struct StreamReader<'a>(pub &'a IStream);
impl Read for StreamReader<'_> {
    fn read(&mut self, output: &mut [u8]) -> io::Result<usize> {
        let mut read = 0;
        let count = output.len().min(u32::MAX as usize) as u32;
        unsafe {
            self.0
                .Read(output.as_mut_ptr().cast(), count, Some(&mut read))
                .ok()
        }
        .map_err(io::Error::other)?;
        Ok(read as usize)
    }
}
impl Seek for StreamReader<'_> {
    fn seek(&mut self, position: SeekFrom) -> io::Result<u64> {
        let (offset, origin) = match position {
            SeekFrom::Start(offset) => (
                i64::try_from(offset).map_err(|_| {
                    io::Error::new(
                        io::ErrorKind::InvalidInput,
                        "Stream offset exceeds its seek range.",
                    )
                })?,
                STREAM_SEEK_SET,
            ),
            SeekFrom::Current(offset) => (offset, STREAM_SEEK_CUR),
            SeekFrom::End(offset) => (offset, STREAM_SEEK_END),
        };
        let mut position = 0;
        unsafe { self.0.Seek(offset, origin, Some(&mut position)) }.map_err(io::Error::other)?;
        Ok(position)
    }
}
