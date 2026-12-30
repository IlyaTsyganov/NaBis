'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../web/mix-worker.js'), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
const N = 3*44100;

async function drive(stall = false) {
  const events=[], frames=[], requests=[], timers=[];
  let now=0;
  const env = {
    self:{}, postMessage:ev=>events.push(ev),
    performance:{now:()=>now}, setTimeout(fn,ms){timers.push(()=>{now+=ms;return fn();});},
    AudioData:class {constructor(data){Object.assign(this,data);} close(){this.closed=true;}},
    async fetch(url) {
      const index=Number(url.split('/').pop());
      requests.push(index);
      const n=index===0?N:1000, data=new Int16Array(n*4);
      for (let i=0; i<n; i++) {
        const pos=(i+index*N)%512;
        data[i]=pos;
        data[n+i]=-pos;
        data[2*n+i]=16384;
        data[3*n+i]=8192;
      }
      return {ok:true,arrayBuffer:async()=>data.buffer};
    },
  };
  vm.runInNewContext(source, env);
  const post=data=>env.self.onmessage({data});
  const stream={getWriter:()=>({write(f){frames.push(f);if(stall)now+=95;}})};
  post({stream,cursor:N-157,frames:N+1000,level:0,id:'x'});
  await settle();
  if (stall) {
    assert.equal(frames.length,1);
    assert(events.at(-1).error && !timers.length);
    return;
  }
  post({level:1});
  while (timers.length) await timers.shift()();
  assert.deepEqual(requests,[0,1]);
  assert.deepEqual(frames.map(f=>f.timestamp),[0,10000,20000]);
  assert.deepEqual(frames.map(f=>f.numberOfFrames),[441,441,275]);
  let sample=0;
  for (const f of frames) {
    assert(f.closed && f.numberOfChannels===2 && f.sampleRate===44100);
    for(let i=0;i<f.numberOfFrames;i++,sample++) {
      const pos=(N-157+sample)%512;
      const gain=Math.max(0,Math.min(1,(sample-440)/353));
      assert(Math.abs(f.data[i*2]-(pos/32768+gain/2))<1e-7);
      assert(Math.abs(f.data[i*2+1]-(-pos/32768+gain/4))<1e-7);
    }
  }
  assert(events.at(-1).done && !events.some(e=>e.error));
}

async function device() {
  const workers=[], fallback=[];
  class Worker {
    constructor(){workers.push(this);}
    postMessage(data){this.last=data;}
    terminate(){this.stopped=true;}
  }
  class Generator {stop(){this.stopped=true;}}
  const api={MediaStreamTrackGenerator:Generator,Worker,MediaStream:class{},AudioData:class{}};
  const media=Object.assign(new EventTarget(),{srcObject:null,currentTime:0,paused:true,
    async play(){this.paused=false;this.currentTime=0;},pause(){this.paused=true;},removeAttribute(){}});
  const env={window:api,...api,Event,setTimeout,clearTimeout};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/pair.js'),'utf8'),env);
  const player=api.NaBisPair.device('x',89,media,resume=>fallback.push(resume));
  await player.play();
  media.currentTime=.24;
  player.setVocal(.83);
  assert.equal(workers[0].last.level,.83);
  player.currentTime=6;
  assert.equal(workers[1].last.cursor,6*44100);
  assert.equal(workers[1].last.level,.83);
  assert(workers[0].stopped);
  workers[0].onerror();
  media.currentTime=.45;
  player.pause();
  player.setVocal(.29);
  assert.equal(player.currentTime,6.45);
  await player.play();
  assert.equal(workers[2].last.cursor,Math.round(6.45*44100));
  assert.equal(workers[2].last.level,.29);
  assert.deepEqual(fallback,[]);
  workers[2].onmessage({data:{sent:90000}});
  assert.deepEqual(fallback,[true]);
  player.dispose();
  workers[2].onerror();
  assert(workers.every(w=>w.stopped));
  assert.deepEqual(fallback,[true]);
}
Promise.all([drive(), drive(true), device()]).then(
  ()=>console.log('Stereo worker: exact samples, page boundary, ramp, tail, pause, seek and fallback OK'),
  error=>{console.error(error);process.exitCode=1;},
);
