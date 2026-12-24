// Run with node tests/player.cjs. Exercise the exact timing functions used by the desktop player.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const js = fs.readFileSync(path.join(__dirname, "../web/main.js"), "utf8");
const {countIn, layoutCue} = Function(js.slice(js.indexOf("function layoutCue()"),js.indexOf("function showCounter("))+
    "\nreturn {countIn, layoutCue};")();
const row = [[["one", .5, 1], ["two", 5.999, 6.5], ["three", 11.5, 12]],
             [["last", 22, 23]]];
assert.equal(countIn(row, 0, 0),null);
assert.equal(countIn(row, 0, 1),null);
assert.equal(countIn(row, 0, 5),null);
assert.equal(countIn(row, 0, 6.49),null);
assert.deepEqual(countIn(row, 0, 6.5),{seconds:5,fraction:1});
assert.deepEqual(countIn(row, 0, 9),{seconds:3,fraction:.5});
assert.equal(countIn(row, 0, 11.5),null);
assert.deepEqual(countIn(row, 1, 17),{seconds:5,fraction:.5});
assert.equal(countIn(row, 1, 22),null);
assert.deepEqual(countIn([[["x", 5, 6]]],0,0),{seconds:5,fraction:1});
const line = w => ({style:{},getBoundingClientRect:()=>({width:w,left:0})});
const els = {current:line(500),upcoming:line(1800),wordLine:line(0)};
Object.assign(global,{innerWidth:1000, $:id=>els[id],getComputedStyle:()=>({fontSize:"80px"}),spans:[]});
layoutCue();
assert.equal(els.current.style.fontSize,"40px");
assert.equal(els.upcoming.style.fontSize,els.current.style.fontSize);
console.log("Rest threshold, ring, seeks and equal lyric sizes OK");
