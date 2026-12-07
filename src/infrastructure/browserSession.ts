import {invokeDesktop} from './desktop';
export interface BrowserSessionChoice{browser:string;profile:string}
export const emptyBrowserSession:BrowserSessionChoice={browser:'',profile:''};
export const getBrowserSession=()=>invokeDesktop<BrowserSessionChoice>('get_browser_session');
export const saveBrowserSession=(choice:BrowserSessionChoice)=>invokeDesktop<BrowserSessionChoice>('set_browser_session',{choice});
