//! App-wide input intent, independent of reviews, presentation preferences and shortcuts.
use crate::reviews::atomic_write;
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Emitter, State};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default,rename_all="camelCase", deny_unknown_fields)]
pub struct InteractionPreferences { pub zoom_step:f64,pub zoom_max:f64, pub seek_step:f64, pub seek_unit:String,pub wheel_seek_step:f64,pub volume_wheel_step:f64,pub io_wheel_step:f64 }
impl Default for InteractionPreferences { fn default()->Self {Self{zoom_step:0.25,zoom_max:16.0,seek_step:5.0,seek_unit:"seconds".into(),wheel_seek_step:5.0,volume_wheel_step:0.05,io_wheel_step:1.0}} }
impl InteractionPreferences {
    fn valid(&self)->bool {
        self.zoom_max.is_finite() && (4.0..=64.0).contains(&self.zoom_max) && self.zoom_step.is_finite() && (0.01..=4.0).contains(&self.zoom_step) && self.seek_step.is_finite()&&self.wheel_seek_step.is_finite()
            && self.volume_wheel_step.is_finite()&&(0.001..=2.0).contains(&self.volume_wheel_step)&&self.io_wheel_step.is_finite()&&(0.001..=3600.0).contains(&self.io_wheel_step)
            && match self.seek_unit.as_str(){"seconds"=>[self.seek_step,self.wheel_seek_step].iter().all(|value|(0.01..=3600.0).contains(value)),"frames"=>[self.seek_step,self.wheel_seek_step].iter().all(|value|(1.0..=10000.0).contains(value)&&value.fract()==0.0),_=>false}
    }
}
#[derive(Clone, Serialize)]
pub struct InteractionSnapshot { pub preferences:InteractionPreferences,pub revision:u64 }
#[derive(Default, Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct InteractionPatch { pub zoom_step:Option<f64>,pub zoom_max:Option<f64>,pub seek_step:Option<f64>,pub seek_unit:Option<String>,pub wheel_seek_step:Option<f64>,pub volume_wheel_step:Option<f64>,pub io_wheel_step:Option<f64> }
#[derive(Serialize,Deserialize)]
struct Saved { version:u8, preferences:InteractionPreferences }
pub struct InteractionPreferencesStore { path:PathBuf,current:Mutex<InteractionSnapshot> }
impl InteractionPreferencesStore {
    pub fn new(path:PathBuf)->Self {
        let preferences=fs::metadata(&path).ok().filter(|metadata|metadata.len()<=4096).and_then(|_|fs::read(&path).ok()).and_then(|bytes|serde_json::from_slice::<Saved>(&bytes).ok()).filter(|saved|saved.version==1&&saved.preferences.valid()).map(|saved|saved.preferences).unwrap_or_default();
        Self{path,current:Mutex::new(InteractionSnapshot{preferences,revision:0})}
    }
    pub fn get(&self)->Result<InteractionSnapshot,String>{self.current.lock().map(|value|value.clone()).map_err(|_|"Could not read interaction settings.".into())}
    pub fn patch(&self,patch:InteractionPatch)->Result<InteractionSnapshot,String>{
        let mut current=self.current.lock().map_err(|_|"Could not save interaction settings.")?;
        let mut next=current.preferences.clone();if let Some(value)=patch.zoom_max{next.zoom_max=value;}if let Some(value)=patch.zoom_step{next.zoom_step=value;}if let Some(value)=patch.seek_step{next.seek_step=value;}if let Some(value)=patch.seek_unit{next.seek_unit=value;}
        if let Some(value)=patch.wheel_seek_step{next.wheel_seek_step=value;}if let Some(value)=patch.volume_wheel_step{next.volume_wheel_step=value;}if let Some(value)=patch.io_wheel_step{next.io_wheel_step=value;}
        if !next.valid(){return Err("Interaction settings are outside their allowed bounds.".into());}
        if next!=current.preferences{let bytes=serde_json::to_vec(&Saved{version:1,preferences:next.clone()}).map_err(|error|error.to_string())?;atomic_write(&self.path,&bytes)?;current.preferences=next;current.revision+=1;}
        Ok(current.clone())
    }
}
#[tauri::command]
pub fn get_interaction_preferences(store:State<'_,InteractionPreferencesStore>)->Result<InteractionSnapshot,String>{store.get()}
#[tauri::command]
pub fn patch_interaction_preferences(app:AppHandle,store:State<'_,InteractionPreferencesStore>,patch:InteractionPatch)->Result<InteractionSnapshot,String>{let next=store.patch(patch)?;let _=app.emit("interaction-preferences-changed",&next);Ok(next)}

#[cfg(test)]mod tests{
    use super::*;
    #[test]fn field_patches_persist_without_overwriting_other_window_settings(){
        let directory=std::env::temp_dir().join(format!("videotape-interaction-{}",crate::unique_id()));let path=directory.join("settings.json");let store=InteractionPreferencesStore::new(path.clone());
        store.patch(InteractionPatch{zoom_step:Some(0.1),..Default::default()}).unwrap();let snapshot=store.patch(InteractionPatch{seek_unit:Some("frames".into()),seek_step:Some(12.0),..Default::default()}).unwrap();assert_eq!(snapshot.preferences.zoom_step,0.1);assert_eq!(snapshot.revision,2);assert_eq!(InteractionPreferencesStore::new(path.clone()).get().unwrap().preferences,snapshot.preferences);
        assert!(store.patch(InteractionPatch{seek_step:Some(2.5),..Default::default()}).is_err());assert!(store.patch(InteractionPatch{zoom_step:Some(f64::NAN),..Default::default()}).is_err());assert_eq!(store.get().unwrap().revision,2);
        store.patch(InteractionPatch{wheel_seek_step:Some(7.0),volume_wheel_step:Some(0.075),io_wheel_step:Some(0.25),..Default::default()}).unwrap();let fresh=InteractionPreferencesStore::new(path.clone()).get().unwrap();assert_eq!(fresh.preferences.wheel_seek_step,7.0);assert_eq!(fresh.preferences.volume_wheel_step,0.075);assert_eq!(fresh.preferences.io_wheel_step,0.25);
        let legacy:InteractionPreferences=serde_json::from_str(r#"{"zoomStep":0.1,"seekStep":5,"seekUnit":"seconds"}"#).unwrap();assert_eq!(legacy.volume_wheel_step,0.05);assert_eq!(legacy.io_wheel_step,1.0);assert_eq!(legacy.wheel_seek_step,5.0);assert_eq!(legacy.zoom_max,16.0);
        store.patch(InteractionPatch{zoom_max:Some(64.0),..Default::default()}).unwrap();assert_eq!(InteractionPreferencesStore::new(path.clone()).get().unwrap().preferences.zoom_max,64.0);
        for maximum in [3.0,65.0,f64::NAN]{assert!(store.patch(InteractionPatch{zoom_max:Some(maximum),..Default::default()}).is_err());}assert_eq!(store.get().unwrap().preferences.zoom_max,64.0);
        fs::remove_file(path).unwrap();fs::remove_dir(directory).unwrap();
    }
}
