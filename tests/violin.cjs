'use strict';
// Exercise the real model without a browser or graphics driver.
const assert = require('node:assert/strict');
const T = require('../web/motion/three.min.js');
global.window = global;
require('../web/motion/turn.js');
require('../web/motion/scores.js');
require('../web/motion/phrases.js');
require('../web/motion/violin.js');
const {root, animate} = makeViolin(T);
const bow = root.getObjectByName('Bow');
assert.ok(bow);
const anchor = bow.parent.position.clone();
// Between the bridge and fingerboard, above the E string.
assert.ok(Math.abs(anchor.x + 81) < .01);
assert.ok(Math.abs(anchor.y + 15.483) < .01);
assert.ok(Math.abs(anchor.z - 57.599) < .01);

let lastVelocity = 0;
const glint = root.getObjectByName('Stop');
const start = EncoreTurn.arrival;
const loop = EncorePhrases.duration("violin");
for (let frame = 0; frame <= loop*120; ++frame) {
  const before = bow.position.y;
  animate(start + frame / 60);
  root.updateMatrixWorld(true);
  const delta = bow.position.y - before;
  assert.ok(Math.abs(delta) < 1.55, 'bow speed');
  if (frame > 1) assert.ok(Math.abs(delta - lastVelocity) < .24, 'smooth reversal');
  lastVelocity = delta;
  // The straight hair spans [-270,270] in bow coordinates. Its contact
  // point must stay on the same string, including at the stroke reversals.
  const contact = new T.Vector3(0, -bow.position.y, 0);
  assert.ok(Math.abs(contact.y) < 270);
  assert.ok(contact.applyMatrix4(bow.matrixWorld).distanceTo(anchor) < 1e-6);
}
const score = EncoreScores.violin;
const tick = score.tempo / 1e6 / score.ppq;
let direction = 1;
for(const [on, length,, pitch] of score.notes) {
  animate(start+on*tick);
  const from = bow.position.y;
  animate(start+on*tick+.04);
  assert.ok(glint.visible);
  assert.ok(Math.abs((glint.position.x+103)/293 - 2**((76-pitch)/12))<1e-6);
  animate(start+(on+length)*tick);
  assert.ok((bow.position.y-from)*direction>0);
  direction *= -1;
}
animate(start+loop-.001);
const last = bow.position.y;
animate(start);
assert.ok(Math.abs(bow.position.y-last)<1e-6);
console.log('Violin stays on the E string, changes stopping point and reverses smoothly');
