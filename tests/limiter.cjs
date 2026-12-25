// No device. Check post-mix stereo limiting, including a peak just after a louder one.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
for (const sampleRate of [44100,48000]) {
  let Processor;
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../web/limiter.js'),'utf8'), {
    sampleRate, AudioWorkletProcessor:class {}, registerProcessor:(name,p)=>{Processor=p;}
  });
  const proc=new Processor(), dry=[], out=[];
  for(let block=0;block<400;block++) {
    const l=new Float32Array(128),r=new Float32Array(128);
    const dst=[new Float32Array(128),new Float32Array(128)];
    for(let i=0;i<128;i++) {
      const t=block*128+i;
      l[i]=t===12461?3:t===12485?-2.8:t===44515?NaN:Math.sin(2*Math.PI*63*t/sampleRate)*(t>21500?1.7:.6);
      r[i]=-.4*l[i];
      dry.push(l[i]);
    }
    proc.process([[l,r]],[dst]);
    for(let i=0;i<128;i++){
      assert(Math.abs(dst[0][i])<.79434);
      assert(Math.abs(dst[1][i]+.4*dst[0][i])<1e-6);
      out.push(dst[0][i]);
    }
  }
  assert.deepEqual(out.slice(proc.delay,12000+proc.delay),dry.slice(0,12000));
}
console.log("Linked stereo and unity gain OK");
