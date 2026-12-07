import test from 'node:test';
import assert from 'node:assert/strict';
import {windowControlsStyle,windowBarsVisibility,chromePresentation} from '../src/domain/chromePresentation.ts';

test('fullscreen style remains independent of window style, visibility and maximization',()=>{
  for(const windowStyle of ['classic','floating'] as const)for(const fullscreenStyle of ['classic','floating'] as const){
    assert.equal(windowControlsStyle(false,windowStyle,fullscreenStyle),windowStyle);
    assert.equal(windowControlsStyle(true,windowStyle,fullscreenStyle),fullscreenStyle);
    assert.equal(windowControlsStyle(true,windowStyle),windowStyle);
    assert.equal(windowControlsStyle(false,windowStyle,fullscreenStyle),windowStyle);
    assert.equal(windowBarsVisibility(true,'always','hover'),'hover');
    assert.equal(chromePresentation(fullscreenStyle,'hover',null).automatic,true);
  }
});
