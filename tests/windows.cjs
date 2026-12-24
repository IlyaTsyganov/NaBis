// Run with node tests/windows.cjs. No media or external services.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const env = {window: {},document:{getElementById() {},documentElement:{classList:{add(){}}}}};
function run(file, ctx) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','web',file),'utf8'), ctx);
}
run('windows.js',env);
const {cueAt,splitRests} = env.window.NaBisWindows;
const rows=splitRests([[['one',8,9],['two',9,10]],[['three',10,11]],[['four',11,12],['five',20,21]],[['six',21,22]]]);
assert.equal(rows.length,5);
const check=(time,top,bottom,count=null)=>{
  const cue=cueAt(rows,time);
  assert.deepEqual(Array.from(cue.slots),[top,bottom]);
  assert.equal(cue.rest?.seconds ?? null,count);
};
check(0,-1,-1);
check(2.999,-1,-1);
check(3,0,1,5);
check(7.5,0,1,1);
check(8,0,1);
check(9.999,0,1);
check(10,2,1);
check(11,2,-1);
check(12,-1,-1);
check(14.999,-1,-1);
check(15,4,3,5);
check(20,4,3);
check(21,4,-1);
check(22,-1,-1);
check(10,2,1);
check(4,0,1,4);
assert.equal(cueAt(rows,17.5).rest.fraction,.5);
assert.equal(cueAt([[['a',4.999,5]]],2).rest,null);
assert.equal(cueAt([[['a',5,6]]],0).rest.seconds,5);
assert.equal(cueAt([[['a',0,.1]],[['b',5.1,5.3]]],.1).rest.seconds,5);
assert.equal(cueAt([[['a',0,.1]],[['b',5.099,5.3]]],.1).rest,null);

let Processor;
const ctx = {sampleRate:44100,AudioWorkletProcessor:class{constructor(){this.port={};}},
  registerProcessor(name,klass){assert.equal(name,'bass-contour');Processor=klass;}};
run('bass.js',ctx);
const processor = new Processor();
const channels = () => [new Float32Array(128), new Float32Array(128)];
const input=channels(), output=channels();
input[0][0]=.5; input[1][0]=-.25;
processor.process([input],[output]);
// The adaptive filter preserves a lone impulse within float precision.
for (let c=0;c<2;c++) assert.ok(output[c].every((v,i)=>Math.abs(input[c][i]-v)<1e-7));
for (let i=0;i<80;i++) {
  processor.process([channels()],[output]);
  assert.ok(output.every(ch=>ch.every(Number.isFinite)));
}
assert.ok(Math.abs(output[0][127])<1e-8);
console.log('Fixed lyric slots, long rests, seeks and automatic bass control OK');

function backingPreference() {
  const src = fs.readFileSync(path.join(__dirname,'..','web','main.js'),'utf8');
  const settings = src.slice(src.indexOf('let options ='), src.indexOf('const languages ='));
  const read = (windows, prefs) => vm.runInNewContext(settings+'\noptions.minus', {
    window:{NaBisWindows:windows}, pref:{get:(k,d)=>prefs[k] ?? d},
  });
  assert.equal(read(true, {}), false);
  assert.equal(read(true, {opts:{minus:true, lang:'ru'}}), false);
  assert.equal(read(true, {windowsExternalMinus:true}), false);
  assert.equal(read(false, {}), true);
  assert.equal(read(false, {opts:{minus:false}}), false);
}
backingPreference();

async function checkRouting() {
  class Node {
    links=new Set();
    connect(node) { this.links.add(node); }
    disconnect(node) { if (node) assert.ok(this.links.delete(node)); else this.links.clear(); }
  }
  const back=new Node(), voice=new Node(), gain=new Node(), dest=new Node();
  let effect, errors=0;
  env.AudioContext = class {
    destination=dest;
    audioWorklet={addModule:async () => {}};
    createGain() {return gain;}
    createMediaElementSource(element) {return element;}
    async resume() {}
  };
  env.AudioWorkletNode=class extends Node {constructor(){super();effect=this;}};
  env.window.NaBisWindows.attach(back,voice,()=>errors++);
  const feeds = (node,next) => assert.ok(node.links.size===1 && node.links.has(next));
  feeds(back,gain); feeds(voice,gain); feeds(gain,dest);
  await new Promise(resolve=>setImmediate(resolve));
  feeds(back,gain); feeds(voice,gain); feeds(gain,effect); feeds(effect,dest);
  assert.equal(errors,0);
  effect.onprocessorerror();
  feeds(back,gain); feeds(voice,gain); feeds(gain,dest);
  assert.ok(!gain.links.has(effect));
  assert.equal(errors,1);
  console.log('Windows backing source and worklet fallback OK');
}
checkRouting().catch(error=>{console.error(error);process.exitCode=1;});

async function localAutoStart() {
  const src = fs.readFileSync(path.join(__dirname,'..','web','main.js'),'utf8');
  const test = {
    live:true, client:'desktop', display:false, loadNo:1, song:null, audio:{paused:true},
    lyricsShift:0, videoShift:0, volume:1, vocalLevel:0, data:null, byId:{local:{}},
    $:()=>({hidden:true}), render(){}, guard:fn=>fn, console,
  };
  const played=[];
  let state={jobs:[{id:'local',state:'working'}], events:[]};
  test.playSong = async id => { played.push(id); };
  test.api = async () => state;
  vm.runInNewContext(src.slice(src.indexOf('let polling ='),src.indexOf('function showGate()'))+
    '\nthis.start = () => { quickStart={id:"local", version:1}; };', test);
  test.start();
  await test.poll();
  assert.equal(played.length,0);
  state.jobs[0].state='done';
  await test.poll();
  await test.poll();
  assert.deepEqual(played,['local']);
  test.start();
  test.song={id:'already-playing'};
  await test.poll();
  test.song=null;
  await test.poll();
  test.start();
  state.jobs[0].cancel=true;
  await test.poll();
  state.jobs[0].cancel=false;
  await test.poll();
  test.start();
  test.loadNo++;
  await test.poll();
  assert.deepEqual(played,['local']);
  console.log('Local quick start: once only, no interruption, respects cancellation and manual playback');
}
localAutoStart().catch(error=>{console.error(error);process.exitCode=1;});
