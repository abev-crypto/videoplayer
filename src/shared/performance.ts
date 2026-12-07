export interface PerformancePreferences {mode:'auto'|'manual';cacheMiB:number;aheadSeconds:number;decoderThreads:number;showBuffered:boolean}
export interface CacheAllocation {packetMiB:number;reverseMiB:number;sequenceMiB:number;thumbnailMiB:number}
export interface PerformanceSnapshot {preferences:PerformancePreferences;allocation:CacheAllocation;revision:number}
