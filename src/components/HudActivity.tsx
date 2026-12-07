import {createContext,useContext,useLayoutEffect} from 'react';

/** Portal menus retain their owning HUD's activity through React ancestry. */
export const HudActivity = createContext<(() => () => void) | null>(null);
export function useHudMenuActivity(){
  const register=useContext(HudActivity);
  useLayoutEffect(()=>register?.(),[register]);
}
