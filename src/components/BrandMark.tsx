import {useId,useMemo} from 'react';
import {brandPath,brandPoints,brandRadius,brandSegments} from '../domain/brandGeometry';
import './brand.css';

export function BrandMark({size=24}:{size?:number}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 32 32" fill="currentColor">{brandSegments.map(({d,width},i)=><path key={i} d={d} stroke="currentColor" strokeWidth={width} strokeLinecap="round"/>)}<path d={brandPath}/></svg>;
}
// Identical timing keeps the bridges attached to their moving endpoints.
const timing = {dur:'2s',repeatCount:'indefinite',keyTimes:'0;.32;.58;.88;1',calcMode:'spline',
  keySplines:'.22 .6 .4 1;.4 0 .6 1;.4 0 .5 1;.4 0 .6 1'} as const;

export function LoadingMark({compact=false}:{compact?:boolean}) {
  const id=useId().replaceAll(':','');
  const motion=useMemo(()=>brandPoints.map(([x,y])=>{
    const angle=Math.random()*2*Math.PI, distance=6+Math.random()*5;
    const dx=Math.cos(angle)*distance, dy=Math.sin(angle)*distance;
    return {x:[x,x+dx,x-dy,x,x].join(';'), y:[y,y+dy,y+dx,y,y].join(';')};
  }),[]);
  return <span className={compact?'loading-mark is-compact':'loading-mark'} aria-hidden="true">
    <svg className="loading-beads" viewBox="-12 -12 56 56" width="48" height="48">
      <defs><filter id={id} filterUnits="userSpaceOnUse" x="-12" y="-12" width="56" height="56" colorInterpolationFilters="sRGB"><feGaussianBlur stdDeviation=".75"/><feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 16 -6"/></filter></defs>
      <g fill="currentColor" filter={'url(#'+id+')'}>
        {brandSegments.map(({from,to,width},i)=><line key={i} stroke="currentColor" strokeLinecap="round" strokeWidth={width}>
          <animate {...timing} attributeName="x1" values={motion[from].x}/><animate {...timing} attributeName="y1" values={motion[from].y}/>
          <animate {...timing} attributeName="x2" values={motion[to].x}/><animate {...timing} attributeName="y2" values={motion[to].y}/>
          <animate dur="2s" repeatCount="indefinite" attributeName="stroke-width" keyTimes="0;.12;.26;.66;.76;.87;1" values={[width,width*.6,0,0,width*.4,width+5,width].join(';')}/>
        </line>)}
        {brandPoints.map(([x,y],i)=><circle key={i} cx={x} cy={y} r={brandRadius}>
          <animate {...timing} attributeName="cx" values={motion[i].x}/><animate {...timing} attributeName="cy" values={motion[i].y}/>
        </circle>)}
      </g>
    </svg><span className="loading-still"><BrandMark size={compact?20:32}/></span>
  </span>;
}
