import {test} from 'node:test';
import assert from 'node:assert/strict';
import {actionForShortcut,normalizeShortcut,shortcutError,shortcutFromEvent,shortcutLabel,validShortcutBindings} from '../src/domain/shortcuts.ts';
const event=(key:string,extra:object={})=>({key,ctrlKey:false,metaKey:false,altKey:false,shiftKey:false,...extra});
test('shortcut keys normalize punctuation, native modifier ordering and default aliases',()=>{
 assert.equal(shortcutFromEvent(event('?',{code:'Slash',shiftKey:true})),'Shift+/');
 assert.equal(actionForShortcut(event('?',{code:'Slash',shiftKey:true})),'shortcutsAlternate');
 assert.equal(actionForShortcut(event('Tab',{ctrlKey:true,shiftKey:true})),'previousTab');
 assert.equal(shortcutFromEvent(event('z',{metaKey:true})),'Ctrl+Z');
 assert.equal(normalizeShortcut('Shift+Ctrl+P'),'Ctrl+Shift+P');
 assert.equal(normalizeShortcut('Ctrl+Ctrl+P'),null);
});
test('effective binding changes remove old keys, permit unassignment and expose conflicts',()=>{
 const bindings={play:'P',reverse:'Alt+R',peekA:null};
 assert.equal(actionForShortcut(event(' '),bindings),null);
 assert.equal(actionForShortcut(event('p'),bindings),'play');
 assert.equal(actionForShortcut(event('q'),bindings),null);
 assert.equal(shortcutLabel('stepBack',bindings),'←');
 assert.ok(validShortcutBindings(bindings));
 assert.match(shortcutError('play','R',{})??'',/Reverse/);
 assert.match(shortcutError('play','Ctrl+0',{})??'',/recovery/);
 assert.equal(validShortcutBindings({play:'R'}),false);
 assert.equal(validShortcutBindings({play:'Shift+Ctrl+P'}),false);
 assert.equal(validShortcutBindings({play:'Escape'}),false);
});
