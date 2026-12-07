//! Screenshot preferences and selected-source metadata. Naming tokens are rendered by the domain layer.
use crate::{media::{display_path,AppState},model::{ExportKind,ExportRequest},reviews::atomic_write};
use serde::{Deserialize,Serialize};
use std::{fs,io::{BufRead,BufReader},path::{Path,PathBuf},sync::{Arc,Mutex},time::Duration};
use tauri::{AppHandle,State};
use tauri_plugin_dialog::DialogExt;

#[derive(Clone,Debug,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ScreenshotPreferences { pub folder:Option<String>,pub tokens:Vec<String>,pub separator:String,pub counter_digits:u8 }
impl Default for ScreenshotPreferences {
    fn default()->Self { Self{folder:None,tokens:vec!["source".into(),"sourceTime".into()],separator:"_".into(),counter_digits:3} }
}
impl ScreenshotPreferences {
    fn validate(&self)->Result<(),String> {
        let allowed=["source","sequence","capturedDate","capturedTime","sourceTime","sourceFrame","counter"];
        let unique:std::collections::HashSet<_>=self.tokens.iter().collect();
        if self.tokens.is_empty() || self.tokens.len()>7 || unique.len()!=self.tokens.len() || self.tokens.iter().any(|token|!allowed.contains(&token.as_str()))
            || !["_","-"," ","."].contains(&self.separator.as_str()) || !(1..=8).contains(&self.counter_digits)
            || self.folder.as_ref().is_some_and(|folder|folder.is_empty()||folder.len()>32000||folder.contains('\0')) {
            return Err("The screenshot naming settings are invalid.".into());
        }
        Ok(())
    }
}
#[derive(Serialize,Deserialize)]
struct SavedPreferences { version:u8,preferences:ScreenshotPreferences }
pub struct ScreenshotSettings { path:PathBuf,value:Mutex<ScreenshotPreferences> }
impl ScreenshotSettings {
    pub fn new(path:PathBuf)->Self {
        let value=fs::metadata(&path).ok().filter(|file|file.len()<=65536).and_then(|_|fs::read(&path).ok())
            .and_then(|bytes|serde_json::from_slice::<SavedPreferences>(&bytes).ok())
            .filter(|saved|saved.version==1&&saved.preferences.validate().is_ok()).map(|saved|saved.preferences).unwrap_or_default();
        Self{path,value:Mutex::new(value)}
    }
    pub fn get(&self)->Result<ScreenshotPreferences,String>{Ok(self.value.lock().map_err(|_|"Could not read screenshot settings.")?.clone())}
    pub fn set(&self,mut preferences:ScreenshotPreferences)->Result<ScreenshotPreferences,String>{
        preferences.validate()?;
        if let Some(folder)=&preferences.folder { preferences.folder=Some(display_path(&usable_folder(folder)?)); }
        let mut value=self.value.lock().map_err(|_|"Could not save screenshot settings.")?;
        let bytes=serde_json::to_vec(&SavedPreferences{version:1,preferences:preferences.clone()}).map_err(|error|error.to_string())?;
        atomic_write(&self.path,&bytes)?;*value=preferences.clone();Ok(preferences)
    }
}
pub fn usable_folder(folder:&str)->Result<PathBuf,String>{
    let path=Path::new(folder).canonicalize().map_err(|error|format!("The screenshot folder is unavailable. Choose another folder in Settings.\n{error}"))?;
    if !path.is_dir(){return Err("The screenshot folder is unavailable. Choose another folder in Settings.".into());}Ok(path)
}
#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ScreenshotName { pub template:String,pub counter_digits:u8 }
impl ScreenshotName {
    pub fn filename(&self,counter:u32)->Result<String,String>{
        if !(1..=8).contains(&self.counter_digits)||self.template.len()>800||self.template.matches("{counter}").count()>1 {
            return Err("The screenshot filename is invalid.".into());
        }
        let numbered=self.template.replace("{counter}",&format!("{:0width$}",counter,width=self.counter_digits as usize));
        let filename=if counter>1&&!self.template.contains("{counter}"){
            format!("{}_{:0width$}.png",numbered.strip_suffix(".png").ok_or("The screenshot filename is invalid.")?,counter,width=self.counter_digits as usize)
        }else{numbered};
        let stem=filename.strip_suffix(".png").ok_or("The screenshot filename is invalid.")?;
        if stem.is_empty()||stem.ends_with(['.',' '])||filename.chars().count()>220||filename.chars().any(|ch|ch.is_control()||"<>:\"/\\|?*{}".contains(ch))
            || ["CON","PRN","AUX","NUL","COM1","COM2","COM3","COM4","COM5","COM6","COM7","COM8","COM9","LPT1","LPT2","LPT3","LPT4","LPT5","LPT6","LPT7","LPT8","LPT9"].contains(&stem.to_ascii_uppercase().as_str()) {
            return Err("The screenshot filename is invalid.".into());
        }Ok(filename)
    }
}
#[derive(Serialize)]
pub struct ScreenshotContext { source:String,sequence:Option<String>,time:f64,frame:usize }

#[tauri::command]
pub fn get_screenshot_preferences(state:State<'_,Arc<AppState>>)->Result<ScreenshotPreferences,String>{state.screenshot_settings.get()}
#[tauri::command]
pub async fn set_screenshot_preferences(state:State<'_,Arc<AppState>>,preferences:ScreenshotPreferences)->Result<ScreenshotPreferences,String>{
    let state=state.inner().clone();tauri::async_runtime::spawn_blocking(move||state.screenshot_settings.set(preferences)).await.map_err(|error|error.to_string())?
}
#[tauri::command]
pub async fn pick_screenshot_folder(app:AppHandle)->Result<Option<String>,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let selected=app.dialog().file().set_title("Choose screenshot folder").blocking_pick_folder();
        selected.map(|file|file.into_path().map(|path|display_path(&path)).map_err(|error|error.to_string())).transpose()
    }).await.map_err(|error|error.to_string())?
}
#[tauri::command]
pub async fn screenshot_context(state:State<'_,Arc<AppState>>,request:ExportRequest,include_frame:bool,operation_id:Option<String>)->Result<ScreenshotContext,String>{
    let state=state.inner().clone();tauri::async_runtime::spawn_blocking(move||{
        let operation=state.operations.begin(operation_id.as_deref())?;
        operation.token().check()?;
        let session=state.session(&request.media_id)?;
        let (_,source,media)=crate::exports::selected_source(&state,&request,Some(operation.token()))?;
        crate::exports::validate_export(&request,&media)?;
        let frame=if include_frame { state.source_frame_index_cancellable(&request.media_id,request.time,Some(operation.token()))? }else{0};
        operation.token().check()?;
        Ok(ScreenshotContext{source:source.file_name().unwrap_or_default().to_string_lossy().into_owned(),sequence:session.sequence.as_ref().map(|value|value.name().to_string()),time:request.time,frame})
    }).await.map_err(|error|error.to_string())?
}
#[tauri::command]
pub async fn save_screenshot(app:AppHandle,state:State<'_,Arc<AppState>>,mut request:ExportRequest,name:ScreenshotName,direct:bool,operation_id:Option<String>)->Result<Option<String>,String>{
    let state=state.inner().clone();tauri::async_runtime::spawn_blocking(move||{
        let operation=state.operations.begin(operation_id.as_deref())?;
        request.kind=ExportKind::Png;crate::exports::save_screenshot(&state,&app,&request,&name,direct,Some(operation.token()))
    }).await.map_err(|error|error.to_string())?
}

impl AppState {
    /// Count original presentation timestamps only when a filename requests the exact frame ordinal.
    pub fn source_frame_index(&self,id:&str,time:f64)->Result<usize,String>{
        self.source_frame_index_cancellable(id,time,None)
    }
    pub fn source_frame_index_cancellable(&self,id:&str,time:f64,cancellation:Option<&crate::cancellation::Cancellation>)->Result<usize,String>{
        crate::cancellation::check(cancellation)?;
        let session=self.session(id)?;
        if let Some(sequence)=&session.sequence{return sequence.index_at(time);}
        if !time.is_finite()||time<0.0{return Err("The screenshot timestamp is invalid.".into());}
        let source=session.original(cancellation)?;let target=time;
        let interval=format!("%{}",time+session.source_start_time+0.0001);
        let args=crate::processes::arguments(&["-v","error","-select_streams","v:0","-read_intervals",&interval,"-show_entries","frame=best_effort_timestamp_time","-of","csv=p=0"]);
        let mut args=args;args.push(source.as_os_str().into());
        // Stream and retain a counter only, even for long/VFR videos.
        self.processes.stream_cancellable(&self.ffprobe,&args,Duration::from_secs(120),move|reader|{
            let mut count=0usize;let mut origin=None;
            for line in BufReader::new(reader).lines(){
                let line=line.map_err(|error|error.to_string())?;
                if let Some(pts)=line.split(',').next().and_then(|text|text.parse::<f64>().ok()).filter(|value|value.is_finite()){
                    let start=*origin.get_or_insert(pts);if pts-start<=target+1e-6{count+=1;}
                }
            }
            Ok(count.saturating_sub(1))
        },cancellation).map_err(|error|format!("Could not determine the source frame number.\n{}",error.message))
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn source_frame_naming_uses_original_vfr_ordinals_instead_of_average_fps(){
        let Some(fixture)=crate::test_support::Fixture::new() else{return};
        let source=fixture.vfr();let session=fixture.state.register_source(&source).unwrap();
        for (time,expected) in [(0.0,0),(0.04,1),(0.10,1),(0.16,2),(0.28,3),(0.48,4),(0.80,5)]{
            assert_eq!(fixture.state.source_frame_index(&session.media.id,time).unwrap(),expected,"time={time}");
        }
    }
    #[test]
    fn screenshot_preferences_are_separate_validated_and_durable(){
        let directory=std::env::temp_dir().join(format!("videotape-screenshots-{}",crate::unique_id()));fs::create_dir_all(&directory).unwrap();
        let path=directory.join("settings.json");let settings=ScreenshotSettings::new(path.clone());
        assert_eq!(settings.get().unwrap(),ScreenshotPreferences::default());
        let mut prefs=ScreenshotPreferences{folder:Some(display_path(&directory)),tokens:vec!["source".into(),"counter".into()],separator:"-".into(),counter_digits:4};
        settings.set(prefs.clone()).unwrap();assert_eq!(ScreenshotSettings::new(path.clone()).get().unwrap(),settings.get().unwrap());
        prefs.tokens.push("source".into());assert!(settings.set(prefs).is_err());
        for template in ["../frame.png","C:\\frame.png","NUL.png","foo?.png","frame.jpg","{counter}{counter}.png"]{assert!(ScreenshotName{template:template.into(),counter_digits:3}.filename(1).is_err());}
        assert_eq!(ScreenshotName{template:"clip_{counter}.png".into(),counter_digits:3}.filename(2).unwrap(),"clip_002.png");
        assert_eq!(ScreenshotName{template:"clip.png".into(),counter_digits:3}.filename(2).unwrap(),"clip_002.png");
        fs::remove_file(path).unwrap();fs::remove_dir(directory).unwrap();
    }
}
