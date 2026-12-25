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

let forward = 0, backward = 0;
for (let frame = 0; frame <= 180; ++frame) {
  const before = bow.position.y;
  animate(frame / 60);
  root.updateMatrixWorld(true);
  const delta = bow.position.y - before;
  if (delta > 0) forward += delta;
  else backward -= delta;
  // The straight hair spans [-270,270] in bow coordinates. Its contact
  // point must stay on the same string, including at the stroke reversals.
  const contact = new T.Vector3(0, -bow.position.y, 0);
  assert.ok(Math.abs(contact.y) < 270);
  assert.ok(contact.applyMatrix4(bow.matrixWorld).distanceTo(anchor) < 1e-6);
}
assert.ok(forward > 100 && backward > 100);
console.log('Violin bow maintains string contact through both directions of travel');
