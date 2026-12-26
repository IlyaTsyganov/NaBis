'use strict';
const assert = require('node:assert/strict');
const { EncoreTurn: motion } = require('../web/motion/turn.js');
const { tracks, angle, arrival, departure, coast } = motion;
const rad = Math.PI / 180;
const dt = 1e-5;
// First paint starts at zero; a cold shader/metadata stall cannot skip arrival.
const clock=motion.createClock();
assert.equal(clock.step(0),0);
assert.equal(clock.step(16),16);
assert.equal(clock.step(1016),16+1000/30);
const stalled=clock.value;
assert.equal(clock.step(1000),stalled);
for(let frame=1;frame<=180;frame++)clock.step(1016+frame*1000/60);
assert(clock.value>arrival*1000+departure*1000);
assert.equal(Object.keys(tracks).length, 10);
for (const [name, track] of Object.entries(tracks)) {
  const turn = t => angle(track, t, 0);
  assert.ok(Math.abs(Math.hypot(...track.axis) - 1) < 1e-8, name);
  assert.ok(Math.abs(turn(arrival) - 11 * rad) < 1e-8, name);
  const left = (turn(arrival) - turn(arrival - dt)) / dt;
  const right = (turn(arrival + dt) - turn(arrival)) / dt;
  assert.ok(Math.abs(left - right) < 1e-4 && right < 0, name + ' arrival speed');
  assert.equal(turn(arrival + coast + 10), 0);
  const readyTurn=t=>angle(track,t,0,true);
  assert.equal(readyTurn(0),track.start);
  assert.equal(readyTurn(arrival),0);
  assert.equal(readyTurn(arrival+.01),0);
  assert.ok(Math.abs((readyTurn(arrival)-readyTurn(arrival-dt))/dt)<.001,name+' ready settled');
  let readyPrevious=track.start;
  for(let frame=1;frame<=120;frame++){
    const current=readyTurn(arrival*frame/120);
    assert.ok(current<=readyPrevious,name+' ready one-way turn');
    readyPrevious=current;
  }
  let readyStep=0;
  for(let frame=1;frame<=120;frame++){
    const t=departure*frame/120;
    const from=angle(track,arrival+t-departure/120,(frame-1)/120,true);
    const to=angle(track,arrival+t,frame/120,true);
    assert.ok(from-to>readyStep,name+' ready accelerating exit');
    readyStep=from-to;
  }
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
console.log('Ten instruments: continuous same-axis coast, early handoff and accelerating exit OK');
