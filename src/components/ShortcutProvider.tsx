import {createContext,useContext} from 'react';
import type {ReactNode} from 'react';
import {shortcutLabel} from '../domain/shortcuts';
import type {ShortcutAction,ShortcutBindings} from '../domain/shortcuts';
const Context=createContext<ShortcutBindings>({});
export function ShortcutProvider({bindings,children}:{bindings:ShortcutBindings;children:ReactNode}){return <Context.Provider value={bindings}>{children}</Context.Provider>;}
export function useShortcuts(){const bindings=useContext(Context);return {bindings,label:(id:ShortcutAction)=>shortcutLabel(id,bindings)};}
