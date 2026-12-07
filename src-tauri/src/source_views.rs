//! Small fingerprint-keyed view intent, independent of reviews, chrome and decoder lifetime.
use crate::reviews::atomic_write;
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SourceFocus { pub x: f64, pub y: f64 }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SourceView { pub zoom: f64, pub focus: SourceFocus, pub flip_x: bool,
    #[serde(default,skip_serializing_if="Vec::is_empty")] pub guides:Vec<SourceGuide>,
    #[serde(default="visible",skip_serializing_if="is_visible")] pub guides_visible:bool }
fn visible()->bool{true} fn is_visible(value:&bool)->bool{*value}
#[derive(Clone,Debug,PartialEq,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SourceGuide{pub id:String,pub axis:String,pub position:f64}
impl Default for SourceView {
    fn default() -> Self { Self { zoom: 1.0, focus: SourceFocus { x: 0.5, y: 0.5 }, flip_x: false,guides:Vec::new(),guides_visible:true } }
}
impl SourceView {
    fn valid(&self) -> bool {
        self.zoom.is_finite() && (1.0..=64.0).contains(&self.zoom)
            && [self.focus.x,self.focus.y].iter().all(|value| value.is_finite() && (0.0..=1.0).contains(value))
            && self.guides.len()<=32 && self.guides.iter().all(|g|!g.id.is_empty()&&g.id.len()<=64&&["x","y"].contains(&g.axis.as_str())&&g.position.is_finite()&&(0.0..=1.0).contains(&g.position))
            && self.guides.iter().map(|g|&g.id).collect::<std::collections::HashSet<_>>().len()==self.guides.len()
    }
}
#[derive(Serialize)]
pub struct SourceViewSnapshot { pub key: String, pub view: SourceView }
#[derive(Serialize, Deserialize)]
struct SavedView { version: u8, view: SourceView }
pub struct SourceViews { directory: PathBuf, access: Mutex<()> }
impl SourceViews {
    pub fn new(directory: PathBuf) -> Self { Self { directory, access: Mutex::new(()) } }
    fn path(&self, key: &str) -> Result<PathBuf,String> {
        if key.is_empty() || key.len() > 128 || !key.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err("The media identity is invalid.".into());
        }
        Ok(self.directory.join(format!("{key}.json")))
    }
    pub fn get(&self, key: &str) -> Result<SourceView,String> {
        let _access = self.access.lock().map_err(|_| "Could not read source view settings.")?;
        let path = self.path(key)?;
        let saved = match fs::metadata(&path) {
            Ok(metadata) if metadata.len() <= 8192 => fs::read(&path).map_err(|error|error.to_string())?,
            Ok(_) => return Ok(SourceView::default()),
            Err(error) if error.kind()==std::io::ErrorKind::NotFound => return Ok(SourceView::default()),
            Err(error) => return Err(error.to_string()),
        };
        Ok(serde_json::from_slice::<SavedView>(&saved).ok().filter(|value|value.version==1 && value.view.valid()).map(|value|value.view).unwrap_or_default())
    }
    pub fn save(&self, key: &str, view: SourceView) -> Result<(),String> {
        if !view.valid() { return Err("The video view settings are invalid.".into()); }
        let _access = self.access.lock().map_err(|_| "Could not save source view settings.")?;
        let contents=serde_json::to_vec(&SavedView{version:1,view}).map_err(|error|error.to_string())?;
        atomic_write(&self.path(key)?,&contents)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn view_settings_roundtrip_by_source_identity_without_review_or_decoder_data() {
        let directory=std::env::temp_dir().join(format!("videotape-views-{}",crate::unique_id()));
        let store=SourceViews::new(directory.clone());
        assert_eq!(store.get("abc123").unwrap(),SourceView::default());
        let view=SourceView{zoom:2.75,focus:SourceFocus{x:0.2,y:0.8},flip_x:true,..Default::default()};
        store.save("abc123",view.clone()).unwrap();
        assert_eq!(SourceViews::new(directory.clone()).get("abc123").unwrap(),view);
        assert_eq!(store.get("def456").unwrap(),SourceView::default());
        store.save("def456",SourceView{zoom:64.0,..view.clone()}).unwrap();assert_eq!(store.get("def456").unwrap().zoom,64.0);fs::remove_file(directory.join("def456.json")).unwrap();
        let guided=SourceView{guides:vec![SourceGuide{id:"guide".into(),axis:"x".into(),position:1./3.}],guides_visible:false,..view.clone()};store.save("def456",guided.clone()).unwrap();assert_eq!(store.get("def456").unwrap(),guided);fs::remove_file(directory.join("def456.json")).unwrap();
        let text=fs::read_to_string(directory.join("abc123.json")).unwrap();
        assert!(!text.contains("mediaId") && !text.contains("review") && !text.contains("time"));
        for zoom in [f64::NAN,f64::INFINITY,0.5,65.0] { assert!(store.save("abc123",SourceView{zoom,..view.clone()}).is_err()); }
        assert!(store.save("abc123",SourceView{focus:SourceFocus{x:-0.1,y:0.5},..view.clone()}).is_err());
        assert!(store.get("../other").is_err());
        fs::write(directory.join("abc123.json"),br#"{"version":2,"view":{"zoom":2,"focus":{"x":0.5,"y":0.5},"flipX":true}}"#).unwrap();
        assert_eq!(store.get("abc123").unwrap(),SourceView::default());
        fs::write(directory.join("abc123.json"),b"invalid json").unwrap();
        assert_eq!(store.get("abc123").unwrap(),SourceView::default());
        fs::remove_file(directory.join("abc123.json")).unwrap();fs::remove_dir(directory).unwrap();
    }
}
