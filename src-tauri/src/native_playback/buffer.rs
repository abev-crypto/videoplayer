//! Read actual demux packet ranges; never synthesize a range from read-ahead goals.
use serde::Serialize;
use std::ffi::{c_void, CStr};
#[derive(Clone, Debug, Default, Serialize)]
pub struct Buffered {
    pub kind: &'static str,
    pub ranges: Vec<Range>,
    pub bytes: u64,
}
#[derive(Clone, Debug, Serialize)]
pub struct Range {
    pub start: f64,
    pub end: f64,
}
use super::node::Node;
unsafe fn field<'a>(node: &'a Node, key: &str) -> Option<&'a Node> {
    if node.format != 8 {
        return None;
    }
    let list = node.data.list.as_ref()?;
    if !(0..=1024).contains(&list.len) || list.keys.is_null() || list.values.is_null() {
        return None;
    }
    for i in 0..list.len as usize {
        let k = *list.keys.add(i);
        if !k.is_null() && CStr::from_ptr(k).to_bytes() == key.as_bytes() {
            return Some(&*list.values.add(i));
        }
    }
    None
}
pub unsafe fn read(data: *const c_void) -> Buffered {
    let mut result = Buffered {
        kind: "packets",
        ..Default::default()
    };
    let Some(node) = (data as *const Node).as_ref() else {
        return result;
    };
    if let Some(bytes) = field(node, "total-bytes").or_else(|| field(node, "fw-bytes")) {
        if bytes.format == 4 {
            result.bytes = bytes.data.int64.max(0) as u64;
        }
    }
    if let Some(ranges) = field(node, "seekable-ranges") {
        if ranges.format == 7 {
            if let Some(list) = ranges.data.list.as_ref() {
                if (0..=128).contains(&list.len) && !list.values.is_null() {
                    for i in 0..list.len as usize {
                        let item = &*list.values.add(i);
                        if let (Some(start), Some(end)) = (field(item, "start"), field(item, "end"))
                        {
                            if start.format == 5 && end.format == 5 {
                                let (a, b) = (start.data.double, end.data.double);
                                if a.is_finite() && b.is_finite() && b > a {
                                    result.ranges.push(Range {
                                        start: a.max(0.),
                                        end: b,
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    result
}

/// Admission needs the entire packet cache, never a forward-only fallback.
pub unsafe fn total_bytes(data:*const c_void)->Option<u64> {
    let node=(data as *const Node).as_ref()?;
    let bytes=field(node,"total-bytes")?;
    (bytes.format==4).then(||bytes.data.int64.max(0)as u64)
}
pub unsafe fn forward_bytes(data:*const c_void)->Option<u64> {
    let node=(data as *const Node).as_ref()?;let bytes=field(node,"fw-bytes")?;
    (bytes.format==4).then(||bytes.data.int64.max(0)as u64)
}
