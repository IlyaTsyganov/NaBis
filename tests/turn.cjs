'use strict';
const assert = require('node:assert/strict');
const { EncoreTurn: motion } = require('../web/motion/turn.js');
const { tracks, angle, arrival, departure, coast } = motion;
const rad = Math.PI / 180;
const dt = 1e-5;
assert.equal(Object.keys(tracks).length, 9);
for (const [name, track] of Object.entries(tracks)) {
  const turn = t => angle(track, t, 0);
  assert.ok(Math.abs(Math.hypot(...track.axis) - 1) < 1e-8, name);
  assert.ok(Math.abs(turn(arrival) - 11 * rad) < 1e-8, name);
  const left = (turn(arrival) - turn(arrival - dt)) / dt;
  const right = (turn(arrival + dt) - turn(arrival)) / dt;
  assert.ok(Math.abs(left - right) < 1e-4 && right < 0, name + ' arrival speed');
  assert.equal(turn(arrival + coast + 10), 0);
  let speed = Infinity;
  for (let frame = 0; frame < 100; frame++) {
    const t = arrival + coast * frame / 100;
    const velocity = (turn(t) - turn(t + dt)) / dt;
    assert.ok(velocity >= 0 && velocity < speed, name + ' coast');
    speed = velocity;
  }
  for (const ready of [arrival, arrival + coast / 2, arrival + coast + 30]) {
    const spin = t => angle(track, ready + t, t / departure);
    assert.ok(Math.abs((turn(ready) - turn(ready - dt)) / dt -
                       (spin(dt) - spin(0)) / dt) < .001, name + ' release speed');
    let previous = 0;
    for (let frame = 1; frame <= 120; frame++) {
      const t = departure * frame / 120;
      const increment = spin(t - departure / 120) - spin(t);
      assert.ok(increment > previous, name + ' uninterrupted acceleration');
      previous = increment;
    }
    assert.ok(spin(departure) < -300 * rad, name + ' exit angle');
  }
}
console.log('Nine instruments: continuous same-axis coast, early handoff and accelerating exit OK');
