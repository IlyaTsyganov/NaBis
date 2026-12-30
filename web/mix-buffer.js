'use strict';
// MSE accepts FLAC in fragmented MP4 on some browsers without a usable
// audio graph. Use verbatim FLAC frames (RFC 9639) to keep sample positions
// exact and encoding cost bounded. Only unplayed packets are replaced.
const RATE = 44100, PAGE = RATE * 3, BLOCK = 441, RAMP = Math.round(.008 * RATE);
const u32 = n => [n>>>24, n>>>16 & 255, n>>>8 & 255, n & 255];
const u16 = n => [n>>>8, n & 255];
const ascii = s => Array.from(s, c => c.charCodeAt(0));
function box(type, ...fields) {
  const payload = fields.flat();
  return [...u32(payload.length+8), ...ascii(type), ...payload];
}
const zero = u32(0), one = u32(1);
function initSegment(){
  const matrix = [0x10000,0,0, 0,0x10000,0, 0,0,0x40000000].flatMap(u32);
  const movie = box('mvhd',zero,zero,zero,u32(RATE),zero,u32(65536),u32(0x1000000),zero,zero,
    matrix,Array(24).fill(0),u32(2));
  const track = box('tkhd',u32(3),zero,zero,one,zero,zero,zero,zero,zero,u32(0x1000000),matrix,zero,zero);
  const media = box('mdhd',zero,zero,zero,u32(RATE),zero,u16(0x55c4),u16(0));
  const handler = box('hdlr',zero,zero,ascii('soun'),zero,zero,zero,[0]);
  const ref = box('dinf',box('dref',zero,one,box('url ',one)));
  // Last metadata block, STREAMINFO, 34 bytes, stereo signed 16-bit.
  const codec = box('dfLa',zero,u32(0x80000022),u16(BLOCK),u16(BLOCK),Array(6).fill(0),
    u32((RATE<<12) | 0x2f0),zero,Array(16).fill(0));
  const format = box('fLaC',zero,one,zero,zero,u16(2),u16(16),zero,u32(RATE<<16),codec);
  const table = box('stbl',box('stsd',zero,one,format),box('stts',zero,zero),box('stsc',zero,zero),
    box('stsz',zero,zero,zero),box('stco',zero,zero));
  const info = box('minf',box('smhd',zero,zero),ref,table);
  const audio = box('trak',track,box('mdia',media,handler,info));
  const extend = box('mvex',box('trex',zero,one,one,zero,zero,zero));
  return new Uint8Array([...box('ftyp',ascii('iso5'),u32(512),ascii('iso5iso6mp41')),
    ...box('moov',movie,audio,extend)]);
}

function crcTable(bits, polynomial) {
  return Uint16Array.from({length:256}, (_,i)=>{
    let n=i<<(bits-8);
    for(let k=0;k<8;++k) n=(n<<1) ^ (n & (1<<(bits-1)) ? polynomial : 0);
    return n & ((1<<bits)-1);
  });
}
const crc8=crcTable(8,7), crc16=crcTable(16,0x8005);
function frameNumber(n){
  if (n<128) return [n];
  const digits=[];
  while(n >= (1 << (6-digits.length))) {
    digits.unshift(128|(n&63));
    n >>>= 6;
  }
  return [(256-(128>>digits.length))|n,...digits];
}

function packet(out, at, number, length, pcm, offset, size, before, level) {
  const start=at;
  const index=frameNumber(number);
  out.set([0xff,0xf8,0x79,0x18,...index,...u16(length-1)],at);
  at += 6+index.length;
  let crc=0;
  for(let i=start;i<at;i++) crc=crc8[crc ^ out[i]];
  out[at++]=crc;
  for(let c=0;c<2;c++) {
    out[at++]=2; // verbatim subframe
    for(let i=0;i<length;i++){
      const p=offset+c*size+i;
      const gain=before===level || i>=RAMP ? level : before+(level-before)*(i+1)/RAMP;
      const value=Math.max(-32768, Math.min(32767, Math.round(pcm[p]+gain*pcm[p+2*size])));
      out[at++]=value>>8;
      out[at++]=value;
    }
  }
  crc=0;
  for(let i=start;i<at;i++) crc=(crc<<8) ^ crc16[((crc>>8)^out[i])&255];
  out[at++]=crc>>8;
  out[at++]=crc;
  return at;
}

let id, base, total, sequence=0;
const pages=new Map();
function read(index) {
  if(!pages.has(index)){
    const size=Math.min(PAGE,total-index*PAGE);
    const task=fetch('/media/'+id+'/window/'+index).then(async response=>{
      if(!response.ok) throw new Error('Missing audio window');
      const pcm=new Int16Array(await response.arrayBuffer());
      if(pcm.length!==4*size) throw new Error('Incomplete audio window');
      return {pcm,size};
    });
    task.catch(()=>pages.delete(index));
    pages.set(index,task);
  }
  return pages.get(index);
}

async function fragment({start,stop,level,before}){
  const first=Math.floor((base+start)/PAGE), last=Math.floor((base+stop-1)/PAGE);
  for(const key of pages.keys()) if(key<first) pages.delete(key);
  const [a,b]=await Promise.all([read(first),read(last)]);
  if(first===last && (last+1)*PAGE<total) read(last+1);
  const count=Math.ceil((stop-start)/BLOCK);
  const out=new Uint8Array(4*(stop-start)+16*count);
  let length=0;
  const samples=[];
  for(let pos=start;pos<stop;pos+=BLOCK){
    const n=Math.min(BLOCK,stop-pos), offset=(base+pos)%PAGE;
    let {pcm,size}=(base+pos)<(first+1)*PAGE ? a : b;
    let from=offset;
    if(offset+n>size){
      // A seek can place a packet across two source windows.
      const tail=size-offset;
      const bridge=new Int16Array(n*4);
      for(let c=0;c<4;c++){
        bridge.set(pcm.subarray(c*size+offset,(c+1)*size),c*n);
        bridge.set(b.pcm.subarray(c*b.size,c*b.size+n-tail),c*n+tail);
      }
      pcm=bridge;size=n;from=0;
    }
    const next=packet(out,length,pos/BLOCK,n,pcm,from,size,before,level);
    samples.push(...u32(n),...u32(next-length));
    length=next;
    before=level;
  }
  const header=box('mfhd',zero,u32(++sequence));
  const tfhd=box('tfhd',u32(0x20000),one);
  const tfdt=box('tfdt',zero,u32(start));
  const trun=box('trun',u32(0x301),u32(count),zero,samples);
  const moof=box('moof',header,box('traf',tfhd,tfdt,trun));
  const bytes=new Uint8Array(moof.length+8+length);
  bytes.set(moof);
  bytes.set(u32(moof.length+8),moof.length-samples.length-4);
  bytes.set(u32(length+8),moof.length);
  bytes.set(ascii('mdat'),moof.length+4);
  bytes.set(out.subarray(0,length),moof.length+8);
  return bytes;
}

self.onmessage=async({data})=>{
  try {
    if(data.id) ({id,base,total}=data);
    const bytes=data.id ? initSegment() : await fragment(data);
    postMessage({bytes},[bytes.buffer]);
  } catch { postMessage({error:true}); }
};
