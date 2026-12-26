'use strict';
// Exercise the real model without a browser or graphics driver.
const assert = require('node:assert/strict');
const T = require('../web/motion/three.min.js');
global.window = global;
require('../web/motion/turn.js');
require('../web/motion/phrases.js');
require('../web/motion/violin.js');
const {root, animate} = makeViolin(T);
const bow = root.getObjectByName('Bow');
assert.ok(bow);
const anchor = bow.parent.position.clone();
// Between the bridge and fingerboard, above the second string.
assert.ok(Math.abs(anchor.x + 81) < .01);
assert.ok(Math.abs(anchor.y - 5.16) < .01);
assert.ok(Math.abs(anchor.z - 59.78) < .01);

let lastVelocity = 0;
const glint = root.getObjectByName('Stop');
const start = EncoreTurn.arrival;
const lengths = [];
for (let frame = 0; frame <= 840; ++frame) {
  const before = bow.position.y;
  animate(start + frame / 60);
  root.updateMatrixWorld(true);
  const delta = bow.position.y - before;
  if (frame % 21 === 0) lengths.push(bow.position.y);
  assert.ok(Math.abs(delta) < 1.55, 'bow speed');
  if (frame > 1) assert.ok(Math.abs(delta - lastVelocity) < .24, 'smooth reversal');
  lastVelocity = delta;
  // The straight hair spans [-270,270] in bow coordinates. Its contact
  // point must stay on the same string, including at the stroke reversals.
  const contact = new T.Vector3(0, -bow.position.y, 0);
  assert.ok(Math.abs(contact.y) < 270);
  assert.ok(contact.applyMatrix4(bow.matrixWorld).distanceTo(anchor) < 1e-6);
}
for (const i of [0,20]) {
  for (const [j, y] of [[0,65],[1,65],[2,87],[3,109],[4,131],[9,65],
                       [10,65],[11,87],[12,109],[13,131],[20,65]]) {
    assert.ok(Math.abs(lengths[i+j]-y)<1e-6,'three short pulses and a sustained return');
  }
  for(const [first,last] of [[4,9],[13,20]]){
    for(let n=i+first;n<i+last;n++)assert.ok(lengths[n]>lengths[n+1]);
  }
}
for (const [eighth, pitch] of [[0,0],[1,67],[4,63],[10,65],[13,62]]) {
  animate(start + (eighth+.5)*.35);
  assert.equal(glint.visible,pitch>62);
  if(glint.visible)assert.ok(Math.abs((glint.position.x+103)/293 - 2**((62-pitch)/12))<1e-6);
}
console.log('Violin stays on the string through two phrases and indicates stopped notes');
