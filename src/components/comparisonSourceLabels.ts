/** Bound the OS picker itself, which does not honor an option's CSS max-width. */
export function comparisonSourceLabel(name:string,index:number,primary=false){
  const prefix=`${index+1} · `,suffix=primary?' · A':'';
  const characters=Array.from(name.replace(/\s+/g,' ')),available=Math.max(6,24-Array.from(prefix+suffix).length);
  if(characters.length<=available)return prefix+characters.join('')+suffix;
  const tail=Math.min(8,available-2),head=available-tail-1;
  return prefix+characters.slice(0,head).join('')+'…'+characters.slice(-tail).join('')+suffix;
}
