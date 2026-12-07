import {isTauri} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {invokeDesktop} from './desktop';
import defaults from '../shared/performanceDefaults.json';
import type {PerformancePreferences,PerformanceSnapshot} from '../shared/performance';
export const defaultPerformance={...defaults,revision:0} as PerformanceSnapshot;
export const performanceSettings={
  get:()=>isTauri()?invokeDesktop<PerformanceSnapshot>('get_performance_preferences'):Promise.resolve(defaultPerformance),
  patch:(patch:Partial<PerformancePreferences>)=>invokeDesktop<PerformanceSnapshot>('patch_performance_preferences',{patch}),
  observe:(accept:(value:PerformanceSnapshot)=>void)=>isTauri()?listen<PerformanceSnapshot>('performance-preferences-changed',event=>accept(event.payload)):Promise.resolve(()=>{}),
};
