/** Three by three mark: 101 / 110 / 010. One geometry for every output. */
export const brandPoints = [[6, 6], [26, 6], [6, 16], [16, 16], [16, 26]] as const;
export const brandRadius = 3.3;
const n = (value:number) => Number(value.toFixed(3));
const connections = [{from:0,to:2,width:3.5},{from:2,to:4,width:1.5},{from:1,to:3,width:1.5},{from:3,to:4,width:3.5}] as const;
export const brandSegments=connections.map(({from,to,width})=>({from,to,d:`M${brandPoints[from].join(' ')}L${brandPoints[to].join(' ')}`,width}));
export const brandPath = brandPoints.map(([x,y])=>`M${n(x-brandRadius)} ${y}a${brandRadius} ${brandRadius} 0 1 0 ${brandRadius*2} 0a${brandRadius} ${brandRadius} 0 1 0 ${-brandRadius*2} 0Z`).join(' ');
export const brandSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#000"/>${brandSegments.map(({d,width})=>`<path d="${d}" stroke="#fff" stroke-width="${width}" stroke-linecap="round"/>`).join('')}<path d="${brandPath}" fill="#fff"/></svg>`;
