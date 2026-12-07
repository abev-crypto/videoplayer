import {createContext,useCallback,useContext,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import type {MediaInfo} from '../shared/contracts';
import {thumbnailPalette,thumbnailPaletteKey} from '../domain/thumbnailPalette';
type Palette=NonNullable<ReturnType<typeof thumbnailPalette>>;
interface Observations {colors:ReadonlyMap<string,Palette>;capture(id:string,image:HTMLImageElement):void}
const Context=createContext<Observations|null>(null);
/** Reuses the first decoded seek thumbnail; it never opens a media source. */
export function ThumbnailPaletteProvider({media,children}:{media:MediaInfo[];children:ReactNode}) {
  const current=useRef(media);current.current=media;
  const cache=useRef(new Map<string,Palette>()),attempted=useRef(new Set<string>());
  const [colors,setColors]=useState<ReadonlyMap<string,Palette>>(cache.current);
  const capture=useCallback((id:string,image:HTMLImageElement)=>{
    const source=current.current.find(media=>media.id===id);if(!source)return;
    const key=thumbnailPaletteKey(source);if(cache.current.has(key)||attempted.current.has(key))return;
    const open=new Set(current.current.map(thumbnailPaletteKey));
    for(const old of attempted.current){if(attempted.current.size<open.size+64)break;if(!open.has(old))attempted.current.delete(old);}
    attempted.current.add(key);
    try {
      const canvas=document.createElement('canvas');canvas.width=12;canvas.height=12;
      const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)return;
      context.drawImage(image,0,0,12,12);const palette=thumbnailPalette(context.getImageData(0,0,12,12).data);if(!palette)return;
      cache.current.set(key,palette);
      for(const old of cache.current.keys()){if(cache.current.size<=open.size+64)break;if(!open.has(old)){cache.current.delete(old);attempted.current.delete(old);}}
      setColors(new Map(cache.current));
    }catch{/* The normal tab remains usable when sampling is unavailable. */}
  },[]);
  return <Context.Provider value={{colors,capture}}>{children}</Context.Provider>;
}
export const useThumbnailPalette=()=>useContext(Context);
