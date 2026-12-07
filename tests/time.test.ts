import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clamp,
  formatSeconds,
  formatShortTime,
  formatTime,
  parseTime,
  displayFrame, formatDisplayTime, parseDisplayTime,
} from "../src/domain/time.ts";

test("frame presentation is zero-based with exclusive duration and strict frame input", () => {
  assert.equal(displayFrame(0,29.97),0);
  assert.equal(displayFrame(12/29.97,29.97),12);
  assert.equal(displayFrame(.101,30,true),4);
  assert.equal(displayFrame(3/30,30,true),3);
  assert.equal(formatDisplayTime(29/29.97,"frames",29.97),"29");
  assert.equal(parseDisplayTime("29","frames",29.97),29/29.97);
  for(const input of ["1.5","-1","NaN","1e3","00:00:01:00","9007199254740992"]) assert.equal(parseDisplayTime(input,"frames",30),null,input);
  assert.equal(parseDisplayTime("00:00:01:00","timecode",29.97),30/29.97);
});

test("seconds and elapsed clock input preserve sub-frame precision", () => {
  assert.equal(parseTime(" 90.125 "), 90.125);
  assert.equal(parseTime(".5"), 0.5);
  assert.equal(parseTime("01:30.125"), 90.125);
  assert.equal(parseTime("1:02:03.004"), 3723.004);
  assert.equal(parseTime("90:00"), 5400);
  assert.equal(parseTime("0"), 0);
});

test("malformed time strings are rejected instead of partially parsed", () => {
  for (const input of [
    "",
    "NaN",
    "Infinity",
    "-1",
    "+1",
    "1e3",
    "5秒",
    "1:60",
    "1:60:00",
    "1:00:60",
    "00:00:00:30",
    "00:00:00:-1",
    "1::2",
    "1:2:3:4:5",
    "1.2.3",
    "1:00junk",
  ]) {
    assert.equal(parseTime(input, 30), null, input);
  }
  assert.equal(parseTime("9".repeat(400)), null);
});

test("CFR timecode round-trips frame boundaries without floating point underflow", () => {
  for (const fps of [24, 25, 30, 50, 60]) {
    for (const frame of [0, 1, fps - 1, fps, fps * 60 + 7, fps * 3600 + 17]) {
      const seconds = frame / fps;
      const code = formatTime(seconds, fps);
      assert.equal(parseTime(code, fps), seconds, `${fps}: ${code}`);
    }
  }
  assert.equal(formatTime(3723.5, 30), "01:02:03:15");
});

test("29.97 and 23.976 use non-drop labels and actual frame duration", () => {
  assert.equal(formatTime(60, 29.97), "00:00:59:28");
  assert.equal(parseTime("00:01:00:00", 29.97), 1800 / 29.97);
  assert.equal(parseTime("00:00:00:29", 29.97), 29 / 29.97);
  assert.equal(parseTime("00:00:00:30", 29.97), null);
  assert.equal(parseTime("00:00:00:24", 23.976), null);
  assert.equal(formatTime(24 / 23.976, 23.976), "00:00:01:00");
});

test("display rounding carries milliseconds into the next second", () => {
  assert.equal(formatSeconds(59.9996), "00:01:00.000");
  assert.equal(formatSeconds(3600.001), "01:00:00.001");
  assert.equal(formatShortTime(59.99), "0:59");
  assert.equal(formatShortTime(3723), "1:02:03");
  assert.equal(formatTime(-1), "00:00:00:00");
  assert.equal(formatSeconds(Infinity), "00:00:00.000");
  assert.equal(formatTime(1, NaN), "00:00:01:00");
  assert.equal(clamp(NaN, 0, 1), 0);
  assert.equal(clamp(3, 0, 1), 1);
});
