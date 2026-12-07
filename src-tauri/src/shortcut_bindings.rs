//! Shortcut validation shares the action and reserved-key catalogs with the UI.
use std::collections::{BTreeMap,BTreeSet};
use serde::Deserialize;
#[derive(Deserialize)]struct Action{key:String}
#[derive(Deserialize)]struct Keys{named:Vec<String>,reserved:Vec<String>,punctuation:String}
pub fn validate(bindings:&BTreeMap<String,Option<String>>)->bool{
    let Ok(catalog)=serde_json::from_str::<BTreeMap<String,Action>>(include_str!("../../src/shared/shortcutCatalog.json"))else{return false};
    let Ok(keys)=serde_json::from_str::<Keys>(include_str!("../../src/shared/shortcutKeys.json"))else{return false};
    if bindings.len()>catalog.len()||bindings.keys().any(|id|!catalog.contains_key(id)){return false;}
    let mut used=BTreeSet::new();
    for(id,action)in catalog{
        let chord=match bindings.get(&id){Some(Some(value))=>value,Some(None)=>continue,None=>&action.key};
        if keys.reserved.contains(chord)||!canonical(chord,&keys)||!used.insert(chord.clone()){return false;}
    }true
}
fn canonical(chord:&str,keys:&Keys)->bool{
    let mut parts=chord.split('+').collect::<Vec<_>>();let Some(key)=parts.pop()else{return false;};
    if !(keys.named.iter().any(|item|item==key)||key.len()==1&&key.bytes().all(|b|b.is_ascii_uppercase()||b.is_ascii_digit()||keys.punctuation.contains(b as char))){return false;}
    let mut last=0;for part in parts{let order=match part{"Ctrl"=>1,"Alt"=>2,"Shift"=>3,_=>return false};if order<=last{return false;}last=order;}true
}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn bindings_validate_effective_defaults_and_reserved_contexts(){
  assert!(validate(&BTreeMap::new()));
  let map=|values:Vec<(&str,Option<&str>)>|values.into_iter().map(|(k,v)|(k.into(),v.map(str::to_owned))).collect();
  assert!(validate(&map(vec![("play",Some("P")),("reverse",None)])));
  assert!(!validate(&map(vec![("play",Some("R"))])));
  assert!(!validate(&map(vec![("play",Some("Ctrl+0"))])));
  assert!(!validate(&map(vec![("unknown",None)])));
  assert!(!validate(&map(vec![("play",Some("Shift+Ctrl+P"))])));
  assert!(!validate(&map(vec![("play",Some("Escape"))])));
 }
}
