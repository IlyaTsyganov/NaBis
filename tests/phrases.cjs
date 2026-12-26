'use strict';
// Exercise the moving parts with the actual MIDI data and no GPU or audio.
const assert=require('node:assert/strict');
global.window=global;
global.THREE=require('../web/motion/three.min.js');
global.document={createElement:()=>({getContext:()=>({
  scale(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){}
})})};
for(const name of ['turn','scores','phrases','devices','synth','accordion','trumpet',
                   'drums','guitar','dj','mic'])require('../web/motion/'+name+'.js');
const start=EncoreTurn.arrival;
const at=(model,t)=>model.animate(start+t,1,0,.4);
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,a+' != '+b);
const tick=name=>EncoreScores[name].tempo/1e6/EncoreScores[name].ppq;
const duration=EncorePhrases.duration;
const frame=(name,t)=>EncorePhrases.frame(name,start+t);

assert.deepEqual(Object.keys(EncoreScores).sort(),Object.keys(EncoreTurn.tracks).sort());
const counts={keys:20,drums:72,guitar:36,mic:75,tape:330,vinyl:413,violin:24,
              accordion:30,dj:149,trumpet:44};
for(const [name,score] of Object.entries(EncoreScores)){
  assert.equal(score.notes.length,counts[name]);
  close(duration(name),tick(name)*score.end);
  assert.equal(frame(name,-.01).energy,0);
  for(const [on,len,ch,note,v] of score.notes){
    assert.ok(len>0&&on>=0&&on+len<=score.end);
    const t=(on+len/2)*tick(name);
    const f=frame(name,t);
    assert.ok(f.keys[note]>0&&f.levels[ch]>0,name+' missed a note');
    assert.ok(v>0&&v<=127);
    close(f.keys[note],frame(name,t+3*duration(name)).keys[note]);
  }
}
function checkKeys(name,model,axis){
  for(const [on,len,,pitch] of EncoreScores[name].notes){
    const hinge=model.root.getObjectByName('Key '+pitch);
    assert.ok(hinge,name+' missing '+pitch);
    at(model,(on+len/2)*tick(name));
    assert.ok(Math.abs(hinge.rotation[axis])>.025,name+' key did not move');
    at(model,-.1);
    close(hinge.rotation[axis],0);
  }
}
checkKeys('keys',makeKeys(THREE),'x');
const accordion=makeAccordion(THREE);
checkKeys('accordion',accordion,'y');
const left=accordion.root.getObjectByName('Key 68').parent.parent;
at(accordion,0);
const compressed=left.position.x;
at(accordion,duration('accordion')/2);
close(compressed-left.position.x,32);
at(accordion,duration('accordion'));
close(left.position.x,compressed);

const brass=makeTrumpet(THREE);
const stems=[1,2,3].map(n=>brass.root.getObjectByName('Valve '+n));
for(const [on,len,ch,note] of EncoreScores.trumpet.notes){
  if(ch!==6)continue;
  at(brass,(on+len/2)*tick('trumpet'));
  const down={64:[1,2],65:[1],68:[2,3],70:[1]}[note];
  for(const [i,stem] of stems.entries())close(stem.position.y,down.includes(i+1)?-10.5:0);
}
at(brass,-.1);
for(const stem of stems)close(stem.position.y,0);

const drums=makeDrums(THREE);
const leftTip=drums.root.getObjectByName('Left stick');
const rightTip=drums.root.getObjectByName('Right stick');
for(const [on,,,pitch] of EncoreScores.drums.notes){
  const t=on*tick('drums');
  at(drums,t);
  if(pitch===40){
    close(leftTip.position.y,73.95);
    close(rightTip.position.y,110.4);
    at(drums,t+.08);
    assert.ok(leftTip.position.y>80&&rightTip.position.y>117);
  }
  if(pitch===49){
    close(rightTip.position.y,152.3);
    assert.ok(leftTip.position.y>85);
  }
}
const guitar=makeGuitar(THREE);
const pick=guitar.root.getObjectByName('Pick');
for(const on of new Set(EncoreScores.guitar.notes.map(n=>n[0]))){
  const chord=EncoreScores.guitar.notes.filter(n=>n[0]===on);
  const t=on*tick('guitar');
  let last=Infinity;
  for(let i=0;i<3;i++){
    at(guitar,t+i*.022);
    assert.ok(pick.position.y<last);
    last=pick.position.y;
    close(pick.position.z,26.35);
    at(guitar,t+i*.022+.015);
    const stop=guitar.root.getObjectByName('Fret '+(6-i));
    assert.ok(stop.visible);
    const fret=chord[i][3]-[40,45,50][i];
    close(stop.position.x,237-445*(1-2**(-fret/12)));
  }
  at(guitar,t+.12);
  assert.ok(pick.position.z>36,'the return stroke should miss the strings');
}
const dj=makeDJ(THREE);
at(dj,.03);
assert.ok(dj.root.getObjectByName('Pad 0').position.z<27);
at(dj,-.1);
close(dj.root.getObjectByName('Pad 0').position.z,28);
const mic=makeMic(THREE);
at(mic,.055);
const singing=mic.root.children.at(-1).rotation.x;
at(mic,-.1);
assert.ok(singing>mic.root.children.at(-1).rotation.x);
console.log('All 1,193 MIDI events, loops, pick, drums, keyboard, valve, microphone and DJ motion OK');
