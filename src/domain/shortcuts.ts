import catalog from "../shared/shortcutCatalog.json" with { type: "json" };
import keys from "../shared/shortcutKeys.json" with { type: "json" };
export type ShortcutAction = keyof typeof catalog;
export const shortcutActions = Object.entries(catalog).map(([id,value])=>[id as ShortcutAction,value.label,value.key] as const);
export type ShortcutBindings = Partial<Record<ShortcutAction,string|null>>;
export interface ShortcutKey { key:string;code?:string;ctrlKey:boolean;metaKey:boolean;altKey:boolean;shiftKey:boolean }
const namedKeys = new Set(keys.named);
const fixed = new Set(keys.reserved);
export function normalizeShortcut(value:string):string|null {
  const pieces=value.split("+");if(!pieces.length)return null;
  const key=pieces.pop()!;
  if(!(namedKeys.has(key)||key.length===1&&(/[A-Z0-9]/.test(key)||keys.punctuation.includes(key))))return null;
  const order=["Ctrl","Alt","Shift"],mods=new Set(pieces);
  if(mods.size!==pieces.length||pieces.some(part=>!order.includes(part)))return null;
  return [...order.filter(part=>mods.has(part)),key].join("+");
}
export function shortcutFromEvent(event:ShortcutKey):string|null {
  const punctuation:Record<string,string>={Space:"Space",BracketLeft:"[",BracketRight:"]",Slash:"/",Comma:",",Period:".",Minus:"-",Equal:"=",Semicolon:";",Quote:"'",Backquote:"\x60",Backslash:"\\"};
  const key=punctuation[event.code??""]??(/^Digit\d$/.test(event.code??'')?event.code!.slice(5):event.key===" "?"Space":event.key.length===1?event.key.toUpperCase():event.key);
  return normalizeShortcut([event.ctrlKey||event.metaKey?"Ctrl":"",event.altKey?"Alt":"",event.shiftKey?"Shift":"",key].filter(Boolean).join("+"));
}
export function shortcutChord(id:ShortcutAction,bindings:ShortcutBindings={}):string|null {
  return Object.prototype.hasOwnProperty.call(bindings,id)?bindings[id]??null:shortcutActions.find(action=>action[0]===id)![2];
}
export function shortcutLabel(id:ShortcutAction,bindings:ShortcutBindings={}):string {
  return (shortcutChord(id,bindings)??"Unassigned").replaceAll("ArrowLeft","←").replaceAll("ArrowRight","→").replaceAll("PageUp","PgUp").replaceAll("PageDown","PgDn");
}
export function actionForShortcut(event:ShortcutKey,bindings:ShortcutBindings={}):ShortcutAction|null {
  const chord=shortcutFromEvent(event);if(!chord)return null;
  return shortcutActions.find(([id])=>shortcutChord(id,bindings)===chord)?.[0]??null;
}
export function shortcutError(id:ShortcutAction,chord:string|null,bindings:ShortcutBindings):string|null {
  if(chord===null)return null;
  if(normalizeShortcut(chord)!==chord)return "Use a letter, number, function key or navigation key.";
  if(fixed.has(chord))return chord==="Ctrl+0"?"Ctrl+0 is reserved for display recovery.":"This key is reserved by Windows or the player.";
  const conflict=shortcutActions.find(([other])=>other!==id&&shortcutChord(other,bindings)===chord);
  return conflict?"Already assigned to "+conflict[1]+".":null;
}
export function validShortcutBindings(value:ShortcutBindings):boolean {
  return Object.keys(value).length<=shortcutActions.length&&Object.entries(value).every(([id,chord])=>
    shortcutActions.some(action=>action[0]===id)&&(chord===null||typeof chord==="string")&&!shortcutError(id as ShortcutAction,chord,value));
}
export const fixedShortcuts = [
  ["Ctrl+0","Restore display defaults (always available)"],["Esc","Cancel active input or drag"],
  ["Enter","Confirm numeric input"],["Right / double click","Enter a number"],["Middle click","Reset a number"],
  ["Alt+wheel / Alt+drag","Zoom / pan timeline"],["Shift+drag","Temporarily bypass snapping"],
  ["Ctrl+Enter","Save note"],["Shift+F10","Open context menu"],
] as const;
/** Compatibility reference; rendered UI uses the same catalog with current bindings. */
export const shortcuts:ReadonlyArray<readonly[string,string]>=[...shortcutActions.map(([id,label])=>[shortcutLabel(id),label] as const),...fixedShortcuts];
