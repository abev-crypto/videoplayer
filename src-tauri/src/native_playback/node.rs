//! Shared libmpv node ABI; all pointed-to storage outlives the synchronous call.
use std::ffi::{c_char, c_int, c_void, CString};
#[repr(C)]
pub(crate) union Data {
    pub(crate) string: *const c_char,
    pub(crate) flag: c_int,
    pub(crate) int64: i64,
    pub(crate) double: f64,
    pub(crate) list: *const List,
}
#[repr(C)]
pub(crate) struct Node {
    pub(crate) data: Data,
    pub(crate) format: c_int,
}
#[repr(C)]
pub(crate) struct List {
    pub(crate) len: c_int,
    pub(crate) values: *const Node,
    pub(crate) keys: *const *const c_char,
}

pub fn string_list(
    values: &[String],
    write: impl FnOnce(*mut c_void) -> Result<(), String>,
) -> Result<(), String> {
    let strings = values
        .iter()
        .map(|s| {
            CString::new(s.as_str()).map_err(|_| "Invalid NUL in native string list.".to_string())
        })
        .collect::<Result<Vec<_>, _>>()?;
    let nodes: Vec<Node> = strings
        .iter()
        .map(|s| Node {
            data: Data { string: s.as_ptr() },
            format: 1,
        })
        .collect();
    let list = List {
        len: nodes.len() as c_int,
        values: nodes.as_ptr(),
        keys: std::ptr::null(),
    };
    let mut root = Node {
        data: Data { list: &list },
        format: 7,
    };
    write(&mut root as *mut Node as *mut c_void)
}
