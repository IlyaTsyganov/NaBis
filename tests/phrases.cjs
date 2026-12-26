'use strict';
// Exercise the real key hinges, valve stems and sticks without WebGL.
const assert=require('node:assert/strict');
global.window=global;
global.THREE=require('../web/motion/three.min.js');
global.document={createElement:()=>({getContext:()=>({
  scale(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){}
})})};
for(const name of ['turn','phrases','devices','synth','accordion','trumpet','drums']){
  require('../web/motion/'+name+'.js');
}
const start=EncoreTurn.arrival;
const at=(model,t)=>model.animate(start+t,1,0,.4);
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' != '+b);

function checkKeys(model,axis,angle,step,expected){
  const keys=[];
  model.root.traverse(node=>{if(node.name.startsWith('Key '))keys.push(node)});
  for(const time of [-.5,0,1,2,-.25]){
    for(const [i,pitch] of expected.entries()){
      at(model,time<0?time:(i+.5+time*expected.length)*step);
      const pressed=keys.filter(k=>Math.abs(k.rotation[axis])>.0001);
      const wanted=time<0||!pitch?[]:['Key '+pitch];
      assert.deepEqual(pressed.map(k=>k.name),wanted);
      if(pressed.length)close(pressed[0].rotation[axis],angle);
    }
  }
}

checkKeys(makeKeys(THREE),'x',.061,.17,[
  76,75,76,75,76,71,74,72,69,69,0,60,64,69,71,71,0,64,68,71,72,72,0,64
]);
const accordion=makeAccordion(THREE);
checkKeys(accordion,'y',-.068,.36,[60,60,67,67,69,69,67,67,65,65,64,64,62,62,60,60]);
const left=accordion.root.getObjectByName('Key 60').parent.parent;
at(accordion,0);
const compressed=left.position.x;
at(accordion,.36*8);
close(compressed-left.position.x,28);
at(accordion,.36*16);
close(left.position.x,compressed);

const brass=makeTrumpet(THREE);
const stems=[1,2,3].map(n=>brass.root.getObjectByName('Valve '+n));
for(const [time,down] of [[-.1,[]],[.1,[]],[.6,[1,3]],[1.2,[]],[1.7,[1]],[2.2,[1,2]],[12.2,[]]]){
  at(brass,time);
  for(const [i,stem] of stems.entries())close(stem.position.y,down.includes(i+1)?-10.5:0);
}
const drums=makeDrums(THREE);
const sticks=['Left stick','Right stick'].map(name=>drums.root.getObjectByName(name));
const hits=[0,3,4,5,6,9,10,11,12,15,18,21,22,23,24,27,28,29,30,31,32,33,34,35];
const tick=60/72/6;
for(let i=0;i<72;i++){
  at(drums,i*tick);
  for(const [hand,stick] of sticks.entries()){
    if(hits.indexOf(i%36)%2===hand)close(stick.position.y,73.95);
    else assert.ok(stick.position.y>74);
  }
  at(drums,(i+.5)*tick);
  assert.ok(sticks.every(s=>s.position.y>74),'no extra impacts');
}
console.log('Keyboard, accordion, trumpet and snare follow the same phrases after looping or restarting');
