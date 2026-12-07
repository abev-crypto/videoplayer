//! Persist a browser/profile choice, never cookies. Only explicit URL retries
//! pass this choice to the bundled extractor; ordinary opens remain anonymous.
use serde::{Deserialize,Serialize};
use std::{ffi::OsString,path::PathBuf,sync::Mutex};
use tauri::State;
#[derive(Clone,Default,Debug,Serialize,Deserialize,PartialEq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Choice {pub browser:String,pub profile:String}
impl Choice {
    pub fn validate(&self)->Result<(),String>{
        let browsers:Vec<String>=serde_json::from_str(include_str!("../../src/shared/browserSessionBrowsers.json")).unwrap_or_default();
        if !self.browser.is_empty()&&!browsers.contains(&self.browser)
            || self.profile.len()>1024 || self.profile.contains(['\0','\r','\n']) || self.profile.contains("::") {
            return Err("Choose a supported browser and a valid profile name or folder.".into());
        } Ok(())
    }
    pub fn arguments(&self)->Result<Vec<OsString>,String>{
        self.validate()?;
        if self.browser.is_empty(){return Err("Choose a browser in URL sign-in settings before retrying.".into());}
        let value=if self.profile.trim().is_empty(){self.browser.clone()}else{format!("{}:{}",self.browser,self.profile.trim())};
        Ok(vec!["--cookies-from-browser".into(),value.into()])
    }
}
pub struct Store{path:PathBuf,current:Mutex<Choice>}
impl Store{
    pub fn new(path:PathBuf)->Self{let value=std::fs::metadata(&path).ok().filter(|m|m.len()<8192).and_then(|_|std::fs::read(&path).ok()).and_then(|b|serde_json::from_slice::<Choice>(&b).ok()).filter(|v|v.validate().is_ok()).unwrap_or_default();Self{path,current:Mutex::new(value)}}
    pub fn get(&self)->Result<Choice,String>{Ok(self.current.lock().map_err(|_|"Could not read browser choice.")?.clone())}
    pub fn set(&self,value:Choice)->Result<Choice,String>{value.validate()?;let mut current=self.current.lock().map_err(|_|"Could not save browser choice.")?;crate::reviews::atomic_write(&self.path,&serde_json::to_vec(&value).map_err(|e|e.to_string())?)?;*current=value.clone();Ok(value)}
}
#[tauri::command]
pub fn get_browser_session(state:State<'_,std::sync::Arc<crate::media::AppState>>)->Result<Choice,String>{state.browser_session.get()}
#[tauri::command]
pub fn set_browser_session(state:State<'_,std::sync::Arc<crate::media::AppState>>,choice:Choice)->Result<Choice,String>{state.browser_session.set(choice)}

/// Do not return raw authenticated extractor output, which could contain headers.
pub fn retry_error(message:&str)->String{
    let text=message.to_lowercase();
    let reason=if text.contains("decrypt")||text.contains("dpapi"){"Windows could not decrypt this browser's cookies. Try another supported browser/profile; protected cookies may be inaccessible."}
        else if text.contains("cookie database")||text.contains("could not copy")||text.contains("permission denied"){"The browser profile is locked or inaccessible. Close that browser, check the profile and retry."}
        else if text.contains("sign in")||text.contains("login")||text.contains("bot"){"The site still requires sign-in or verification. Check that this browser profile can play the URL; browser sign-in cannot resolve every restriction."}
        else if text.contains("403")||text.contains("401")||text.contains("private"){"The site denied access. The account may lack permission or the link may have expired."}
        else{"The URL could not be opened with this browser session. Check the URL and browser/profile, then retry."};
    format!("Browser session retry failed.\n{reason}")
}
/// Resolver files may be written only without cookie/header credentials. The
/// downloader reads the same explicitly selected browser again in memory.
pub fn without_credentials(value:&mut serde_json::Value){match value{
    serde_json::Value::Object(map)=>{map.retain(|key,_|!["cookie","cookies","authorization","proxy-authorization","set-cookie"].contains(&key.to_ascii_lowercase().as_str()));for value in map.values_mut(){without_credentials(value);}},
    serde_json::Value::Array(values)=>for value in values{without_credentials(value);},_=>{}}}
#[cfg(test)] mod tests{use super::*;
 #[test]fn browser_choice_roundtrips_without_cookie_data(){let dir=std::env::temp_dir().join(crate::unique_id());let path=dir.join("choice.json");let store=Store::new(path.clone());assert_eq!(store.get().unwrap(),Choice::default());let choice=Choice{browser:"edge".into(),profile:"Profile 1".into()};store.set(choice.clone()).unwrap();assert_eq!(Store::new(path.clone()).get().unwrap(),choice);assert_eq!(choice.arguments().unwrap(),vec![OsString::from("--cookies-from-browser"),OsString::from("edge:Profile 1")]);assert!(Choice{browser:"unknown".into(),profile:String::new()}.arguments().is_err());let mut json=serde_json::json!({"cookies":"secret","formats":[{"http_headers":{"Cookie":"secret","Authorization":"secret","User-Agent":"agent"}}]});without_credentials(&mut json);assert!(!json.to_string().contains("secret"));assert!(json.to_string().contains("agent"));std::fs::remove_file(path).unwrap();std::fs::remove_dir(dir).unwrap();}
}
