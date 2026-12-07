export interface TimeRange {start:number;end:number}
export interface BufferedInfo {kind:'packets'|'decoded'|'browser';ranges:TimeRange[];bytes?:number}
