'use strict';
// Exercise the real model without a browser or graphics driver.
const assert = require('node:assert/strict');
const T = require('../web/motion/three.min.js');
global.window = global;
require('../web/motion/violin.js');
const {root, animate} = makeViolin(T);
const bow = root.getObjectByName('Bow');
assert.ok(bow);
const anchor = bow.parent.position.clone();
// Between the bridge and fingerboard, above the second string.
assert.ok(Math.abs(anchor.x + 81) < .01);
assert.ok(Math.abs(anchor.y - 5.16) < .01);
assert.ok(Math.abs(anchor.z - 59.78) < .01);

let forward = 0, backward = 0, lastVelocity = 0;
const reversals = [];
for (let frame = 0; frame <= 600; ++frame) {
  const before = bow.position.y;
  animate(frame / 60);
  root.updateMatrixWorld(true);
  const delta = bow.position.y - before;
  if (delta * lastVelocity < 0) reversals.push(frame / 60);
  assert.ok(Math.abs(delta) < 1.55, 'bow speed');
  if (frame > 1) assert.ok(Math.abs(delta - lastVelocity) < .24, 'smooth reversal');
  lastVelocity = delta;
  if (delta > 0) forward += delta;
  else backward -= delta;
  // The straight hair spans [-270,270] in bow coordinates. Its contact
  // point must stay on the same string, including at the stroke reversals.
  const contact = new T.Vector3(0, -bow.position.y, 0);
  assert.ok(Math.abs(contact.y) < 270);
  assert.ok(contact.applyMatrix4(bow.matrixWorld).distanceTo(anchor) < 1e-6);
}
assert.ok(forward > 250 && backward > 250);
assert.equal(reversals.length, 6);
for (const [i, start] of reversals.slice(1).entries()) {
  const duration = start - reversals[i];
  assert.ok(duration > 1.55 && duration < 1.9, 'legato stroke duration');
}
console.log('Violin bow maintains string contact through both directions of travel');
