import {useLayoutEffect,useRef} from "react";
import type {RefObject} from "react";
import type {SequenceImage} from "../hooks/sequenceTransport";
import {hasPictureMargins,letterboxCanvasSize} from "../domain/letterbox";
import type {PictureRectangle} from "../domain/letterbox";
import "./letterbox.css";

/** Reuse the displayed video/bitmap; never load a second decoder or source image. */
export function LetterboxBackdrop({enabled,video,frame,view,image,flipX=false,sourceKey}:{
  enabled:boolean;video:RefObject<HTMLVideoElement|null>;frame?:SequenceImage|null;
  view:{width:number;height:number};image:PictureRectangle;flipX?:boolean;sourceKey?:string;
}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const visible=enabled&&view.width>0&&view.height>0&&hasPictureMargins({x:0,y:0,...view},image);
  useLayoutEffect(()=>{
    const target=canvas.current;if(!visible||!target)return;
    const context=target.getContext("2d");if(!context)return;
    const size=letterboxCanvasSize(view.width,view.height);
    if(target.width!==size.width||target.height!==size.height){target.width=size.width;target.height=size.height;}
    const element=video.current;
    const draw=()=>{
      const source=frame?.bitmap??element;
      if(!source||element===source&&element.readyState<2)return;
      const width=frame?.bitmap.width??element?.videoWidth??0,height=frame?.bitmap.height??element?.videoHeight??0;
      if(!width||!height)return;
      const sx=size.width/view.width,sy=size.height/view.height;
      context.clearRect(0,0,size.width,size.height);context.save();
      context.beginPath();context.rect(0,0,size.width,size.height);context.rect(image.x*sx,image.y*sy,image.width*sx,image.height*sy);context.clip("evenodd");
      context.fillStyle="#070809";context.fillRect(0,0,size.width,size.height);
      context.filter=`blur(${16*Math.max(sx,sy)}px)`;context.globalAlpha=.28;
      const scale=Math.max((size.width+16)/width,(size.height+16)/height),w=width*scale,h=height*scale;
      if(flipX){context.translate(size.width,0);context.scale(-1,1);}
      context.drawImage(source,(size.width-w)/2,(size.height-h)/2,w,h);context.restore();
    };
    draw();
    if(frame||!element)return;
    let callback:number|null=null;
    const schedule=()=>{if(callback===null&&!element.paused&&element.requestVideoFrameCallback)callback=element.requestVideoFrameCallback(()=>{callback=null;draw();schedule();});};
    const changed=()=>{draw();schedule();};
    const paused=()=>{if(callback!==null){element.cancelVideoFrameCallback(callback);callback=null;}draw();};
    for(const name of ["loadeddata","seeked","resize","play"])element.addEventListener(name,changed);
    element.addEventListener("pause",paused);schedule();
    return()=>{if(callback!==null)element.cancelVideoFrameCallback(callback);for(const name of ["loadeddata","seeked","resize","play"])element.removeEventListener(name,changed);element.removeEventListener("pause",paused);};
  },[visible,video,frame,view.width,view.height,image.x,image.y,image.width,image.height,flipX,sourceKey]);
  return visible?<canvas ref={canvas} className="letterbox-backdrop" aria-hidden="true"/>:null;
}
