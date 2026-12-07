export interface PictureRectangle { x:number;y:number;width:number;height:number }
export function hasPictureMargins(view:PictureRectangle,image:PictureRectangle):boolean {
  return image.x>view.x+.1||image.y>view.y+.1||image.x+image.width<view.x+view.width-.1||image.y+image.height<view.y+view.height-.1;
}
/** One bounded quarter-size fallback surface; source decoding remains shared. */
export function letterboxCanvasSize(width:number,height:number) {
  const factor=Math.min(.25,1024/Math.max(1,width,height));
  return {width:Math.max(1,Math.ceil(width*factor)),height:Math.max(1,Math.ceil(height*factor))};
}
