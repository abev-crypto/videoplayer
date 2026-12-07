/** Browser link drags prefer URI lists; preserve URL path/query case. */
export function droppedUrls(uriList:string,plain:string):string[]{
  const values=(uriList||plain).split(/\r?\n/).map(v=>v.trim()).filter(v=>v&&!v.startsWith('#'));
  if(!values.length||values.some(v=>!/^https?:\/\//i.test(v)))return [];
  return [...new Set(values)];
}
