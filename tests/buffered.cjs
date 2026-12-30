'use strict';
const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');

async function packets(){
  const page=132300, base=page-107, total=base+441*231+115;
  const data=[], fetched=[];
  const ctx={
    self:{},
    postMessage({bytes,error}){assert(!error);data.push(Buffer.from(bytes));},
    async fetch(url){
      const index=Number(url.split('/').pop());
      fetched.push(index);
      const n=Math.min(page,total-index*page);
      const pcm=new Int16Array(4*n);
      for(let j=0;j<n;j++){
        const pos=(index*page+j)%500;
        pcm[j]=pos;
        pcm[n+j]=-pos;
        pcm[2*n+j]=16000;
        pcm[3*n+j]=8000;
      }
      return {ok:true,arrayBuffer:async()=>pcm.buffer};
    },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/mix-buffer.js'),'utf8'),ctx);
  const post=data=>ctx.self.onmessage({data});
  await post({id:'demo',base,total});
  await post({start:0,stop:44100,before:0,level:0});
  await post({start:44100,stop:88200,before:0,level:1});
  await post({start:88200,stop:total-base,before:1,level:1});
  assert.deepEqual(fetched,[0,1]);
  assert(data[0].includes('dfLa'));
  for(const [i,bytes] of data.slice(1).entries()){
    const at=bytes.indexOf('tfdt');
    assert.equal(bytes.readUInt32BE(at+8),i*44100);
    assert.equal(bytes.readUInt32BE(bytes.indexOf('trun')+12),bytes.indexOf('mdat')+4);
  }
  assert.deepEqual(Array.from(vm.runInNewContext('frameNumber(65536)',ctx)),[240,144,128,128]);
  if(process.argv.includes('--emit'))process.stdout.write(Buffer.concat(data));
  else console.log('MediaSource: stereo windows, ramp packets, numbering, final fragment OK');
}

function legacyContext(){
  let attempts=0, ctx;
  const env={window:{AudioContext:class {
    constructor(opts){
      attempts++;
      if(opts)throw new TypeError('no options');
      ctx=this;
      this.state='running';
    }
  }}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/pair.js'),'utf8'),env);
  assert.equal(env.window.NaBisPair.unlock(),ctx);
  assert.equal(attempts,2);
  assert.equal(env.window.NaBisPair.buffered('demo',90,{},()=>{}),null);
}
legacyContext();
packets().catch(error=>{console.error(error);process.exitCode=1;});
