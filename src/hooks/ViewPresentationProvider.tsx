import {createContext,useContext,useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {followView,restingViewVelocity} from '../domain/viewPresentation';
import type {PresentationView} from '../domain/viewPresentation';
const Context=createContext<PresentationView|null>(null);
/** One short presentation clock for A/B; saved values and interaction targets stay immediate. */
export function ViewPresentationProvider({zoom,focus,enabled,scopeKey,children}:PresentationView&{enabled:boolean;scopeKey?:string;children:ReactNode}) {
  const target={zoom,focus},shown=useRef(target),previous=useRef({zoom,scopeKey}),[frame,setFrame]=useState(target);
  const running=useRef(false),velocity=useRef(restingViewVelocity());
  const [query]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)'));
  const [reduced,setReduced]=useState(query.matches);
  useEffect(()=>{const change=()=>setReduced(query.matches);query.addEventListener('change',change);return()=>query.removeEventListener('change',change);},[query]);
  useLayoutEffect(()=>{
    const before=previous.current;previous.current={zoom,scopeKey};
    if(!enabled||query.matches||before.scopeKey!==scopeKey||(before.zoom===zoom&&!running.current)){
      running.current=false;velocity.current=restingViewVelocity();shown.current=target;setFrame(target);return;
    }
    // Wheel targets and follow-up Fit focus corrections keep the displayed
    // position and velocity; continuous scrolling never restarts a tween.
    running.current=true;let previousTime=performance.now(),request=0;
    const tick=(now:number)=>{const next=followView(shown.current,velocity.current,target,(now-previousTime)/1000);previousTime=now;shown.current=next.view;velocity.current=next.velocity;setFrame(next.view);running.current=!next.settled;if(running.current)request=requestAnimationFrame(tick);};
    request=requestAnimationFrame(tick);return()=>cancelAnimationFrame(request);
  },[zoom,focus.x,focus.y,scopeKey,enabled,reduced,query]);
  return <Context.Provider value={frame}>{children}</Context.Provider>;
}
export const useViewPresentation=()=>useContext(Context);
