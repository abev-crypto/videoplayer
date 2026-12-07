import type {Point} from './geometry.ts';
export interface PresentationView {zoom:number;focus:Point}
export interface ViewVelocity {zoom:number;x:number;y:number}
export const restingViewVelocity=():ViewVelocity=>({zoom:0,x:0,y:0});
/** Critically damped pursuit: preserve momentum as wheel targets advance, then settle. */
export function followView(view:PresentationView,velocity:ViewVelocity,target:PresentationView,seconds:number){
  const dt=Math.max(0,seconds),omega=18;
  const axis=(value:number,speed:number,goal:number)=>{
    if((goal-value)*speed<0)speed=0;
    const offset=value-goal,decay=Math.exp(-omega*dt),coefficient=speed+omega*offset;
    const next=goal+(offset+coefficient*dt)*decay,nextSpeed=(speed-omega*coefficient*dt)*decay;
    if((goal-next)*(goal-value)<0||Math.abs(next-goal)<.00001&&Math.abs(nextSpeed)<.0001)return[goal,0] as const;
    return[next,nextSpeed] as const;
  };
  const[z,vz]=axis(Math.log(view.zoom),velocity.zoom,Math.log(target.zoom)),[x,vx]=axis(view.focus.x,velocity.x,target.focus.x),[y,vy]=axis(view.focus.y,velocity.y,target.focus.y);
  const settled=vz===0&&vx===0&&vy===0&&Math.abs(z-Math.log(target.zoom))<.00001&&Math.abs(x-target.focus.x)<.00001&&Math.abs(y-target.focus.y)<.00001;
  return{view:settled?target:{zoom:Math.exp(z),focus:{x,y}},velocity:{zoom:vz,x:vx,y:vy},settled};
}
