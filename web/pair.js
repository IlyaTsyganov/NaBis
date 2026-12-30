'use strict';

// A song with two stems has one transport. Device-specific effects and
// permissions remain with the host. A vocal change never starts a decoder.
window.NaBisPair = (() => {
  // audio_engine.encode writes stereo 44.1 kHz MP3s up to 12 minutes long.
  // Keep the *decoded* pair at source rate even on 96/192 kHz outputs.
  // Two 12-minute stereo float buffers take ~485 MiB at that rate.
  const STEM_RATE = 44100, MiB = 1024 * 1024;
  async function load(id, duration, element, signal, options) {
    const {ctx, limit = 512 * MiB} = options;
    if (!Number.isFinite(duration) || duration <= 0 || duration > 12 * 60) return null;
    const decoder = ctx.sampleRate === STEM_RATE || typeof OfflineAudioContext === 'undefined'
      ? ctx : new OfflineAudioContext(2, 1, STEM_RATE);
    const estimate = duration * decoder.sampleRate * 4 * Float32Array.BYTES_PER_ELEMENT;
    if (estimate > limit) return null;
    function checkActive() {
      if (signal.aborted) throw new Error('Cancelled');
    }
    async function read(name) {
      checkActive();
      const response = await fetch('/media/' + id + '/' + name + '.mp3', {signal});
      if (!response.ok) throw new Error('Missing stem');
      const bytes = await response.arrayBuffer();
      checkActive();
      const buffer = await decoder.decodeAudioData(bytes);
      checkActive();
      return buffer;
    }
    // Avoid overlapping two large decoder scratch allocations. Playback
    // still uses the same live context and a single scheduled start time.
    const buffers = estimate > (options.parallelLimit ?? 256 * MiB)
      ? [await read('music'), await read('vocal')]
      : await Promise.all([read('music'), read('vocal')]);
    if (buffers.some(b => Math.abs(b.duration - duration) > .15) ||
        Math.abs(buffers[0].length - buffers[1].length) > 1 ||
        buffers.some(b => b.sampleRate !== decoder.sampleRate || b.numberOfChannels > 2) ||
        buffers.reduce((sum,b) => sum + b.length * b.numberOfChannels * 4, 0) > limit) return null;
    const gains = [ctx.createGain(), ctx.createGain()];
    options.connect(...gains);
    let volume = element.volume, muted = element.muted, level = 0;
    let offset = 0, start = 0, sources, ended = false, pending = 0, disposed = false;
    let presented = 0;
    gains[0].gain.value = muted ? 0 : volume;
    gains[1].gain.value = 0;
    function mix() {
      const master = muted ? 0 : volume;
      gains[0].gain.setTargetAtTime(master, ctx.currentTime, .008);
      gains[1].gain.setTargetAtTime(master * level, ctx.currentTime, .008);
    }
    function position() {
      if (!sources) return offset;
      const clock = options.outputTime ? options.outputTime() : ctx.currentTime;
      // Some drivers report repeated or slightly out-of-order output timestamps.
      presented = Math.max(presented, offset + Math.max(0, clock - start));
      return Math.min(duration, presented);
    }
    function emit(name) { element.dispatchEvent(new Event(name)); }
    function halt() {
      if (!sources) return;
      // Resume at the first unrendered sample, including audio already
      // queued to the output device when the pause command arrived.
      offset = Math.min(duration, offset + Math.max(0, ctx.currentTime - start));
      for (const source of sources) {
        source.onended = null;
        source.stop();
        source.disconnect();
      }
      sources = null;
    }
    function run() {
      ended = false;
      presented = offset;
      const pair = buffers.map((buffer, index) => {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(gains[index]);
        return source;
      });
      sources = pair;
      pair[0].onended = () => {
        if (sources !== pair) return;
        halt();
        ended = true;
        offset = duration;
        emit('pause');
        emit('ended');
      };
      start = ctx.currentTime + .025;
      try {
        for (const source of pair) source.start(start, offset);
      } catch (error) {
        sources = null;
        for (const source of pair) {
          source.onended = null;
          try { source.stop(); } catch {}
          source.disconnect();
        }
        throw error;
      }
    }
    return {
      paired:true, duration, seeking:false,
      get volume() { return volume; },
      set volume(v) { volume = v; mix(); },
      get muted() { return muted; },
      set muted(m) { muted = m; mix(); },
      setVocal(v) { level = v; mix(); },
      get paused() { return !sources; },
      get ended() { return ended; },
      get currentTime() { return position(); },
      set currentTime(t) {
        const playing = Boolean(sources);
        halt();
        offset = Math.max(0, Math.min(t, duration));
        ended = false;
        if (playing) run();
      },
      async play() {
        if (sources || disposed) return;
        const ticket = ++pending;
        if (ctx.state !== 'running') {
          if (options.resume) await options.resume();
          else await ctx.resume();
        }
        if (ticket !== pending || disposed) return;
        if (ended || offset >= duration) offset = 0;
        run();
        emit('play');
        emit('playing');
      },
      pause() {
        ++pending;
        if (!sources) return;
        halt();
        emit('pause');
      },
      dispose() {
        disposed = true;
        ++pending;
        halt();
        buffers.length = 0;
        for (const node of gains) node.disconnect();
        options.release?.(gains[0]);
      },
    };
  }

  // Three seconds of both stereo stems per request. A single four-channel
  // source feeds two stereo gains. At most three windows are held at a time.
  async function rolling(id, duration, element, signal, options) {
    const {ctx} = options;
    const seconds = 3;
    const frames = Math.round(duration * STEM_RATE);
    duration = frames / STEM_RATE;
    async function read(index, abort) {
      const response = await fetch('/media/' + id + '/window/' + index, {signal:abort});
      if (!response.ok) throw new Error('Missing audio window');
      const data = new Int16Array(await response.arrayBuffer());
      const size = Math.min(seconds * STEM_RATE, frames - index * seconds * STEM_RATE);
      if (abort.aborted || data.length !== size * 4) throw new Error('Incomplete audio window');
      const buffer = ctx.createBuffer(4, size, STEM_RATE);
      for (let channel = 0; channel < 4; ++channel) {
        const output = buffer.getChannelData(channel);
        for (let i=0, p=channel*size; i<size; ++i) output[i] = data[p+i] / 32768;
      }
      return buffer;
    }
    const cache = new Map([[0, await read(0, signal)]]);
    const split = ctx.createChannelSplitter(4);
    const gains = [ctx.createGain(), ctx.createGain()];
    for (let i=0; i<2; ++i) {
      const stereo = ctx.createChannelMerger(2);
      split.connect(stereo, i*2, 0);
      split.connect(stereo, i*2+1, 1);
      stereo.connect(gains[i]);
    }
    options.connect(...gains);
    let volume=element.volume, muted=element.muted, level=0;
    gains[0].gain.value = muted ? 0 : volume;
    gains[1].gain.value = 0;
    function mix() {
      const master = muted ? 0 : volume;
      gains[0].gain.setTargetAtTime(master, ctx.currentTime, .008);
      gains[1].gain.setTargetAtTime(master * level, ctx.currentTime, .008);
    }

    const active = new Set();
    let pending, controller, loading=false, playing=false, disposed=false, ended=false;
    let offset=0, presented=0, origin=0, until=0;
    function position(now) {
      return playing ? Math.max(offset, Math.min(until, now-origin)) : offset;
    }
    function emit(name) { element.dispatchEvent(new Event(name)); }
    function halt() {
      pending = null;
      controller?.abort();
      controller = null;
      loading = false;
      offset = position(ctx.currentTime);
      playing = false;
      for (const node of active) {
        node.onended = null;
        node.stop();
        node.disconnect();
      }
      active.clear();
    }
    function schedule(buffer, index, ticket) {
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(split);
      // A late packet freezes both stems and the lyric clock together.
      // No audio or lyrics are skipped while waiting for the network.
      if (origin + until < ctx.currentTime || until === offset) {
        offset = until;
        origin = ctx.currentTime + .025 - offset;
      }
      const at = origin + until, skip = until - index * seconds;
      const end = Math.min((index+1)*seconds, duration);
      node.onended = () => {
        if (controller !== ticket) return;
        active.delete(node);
        node.disconnect();
        cache.delete(index);
        if (end === duration) {
          halt();
          offset = duration;
          ended = true;
          emit('pause');
          emit('ended');
        } else fill(ticket);
      };
      node.start(at, skip);
      active.add(node);
      until = end;
    }
    async function fill(ticket) {
      if (loading || !playing || controller !== ticket) return;
      loading = true;
      try {
        while (until < duration && active.size < 3) {
          const index = Math.floor(until / seconds);
          let buffer = cache.get(index);
          if (!buffer) {
            try {
              buffer = await read(index, ticket.signal);
            } catch (error) {
              // Keep the queued audio during one transient transfer failure.
              if (ticket.signal.aborted) return;
              buffer = await read(index, ticket.signal);
            }
            if (controller !== ticket) return;
            cache.set(index, buffer);
          }
          schedule(buffer, index, ticket);
        }
      } catch {
        if (controller !== ticket) return;
        halt();
        emit('pause');
        emit('nabis-buffer-error');
      } finally {
        if (controller === ticket) loading = false;
      }
    }
    function run() {
      const index = Math.floor(offset/seconds);
      for (const i of cache.keys()) if (i < index || i > index+2) cache.delete(i);
      ended = false;
      playing = true;
      presented = until = offset;
      controller = new AbortController();
      fill(controller);
    }
    return {
      paired:true, rolling:true, duration, seeking:false,
      get volume(){return volume;}, set volume(v){volume=v;mix();},
      get muted(){return muted;}, set muted(m){muted=m;mix();},
      setVocal(v){level=v;mix();},
      get paused(){return !playing;},
      get ended(){return ended;},
      get currentTime(){
        if (!playing) return offset;
        return presented = Math.max(presented, position(options.outputTime()));
      },
      set currentTime(t){
        const wasPlaying = playing;
        halt();
        offset = Math.max(0,Math.min(t,duration));
        ended = false;
        if (wasPlaying && offset < duration) run();
        else if (wasPlaying) {
          ended = true;
          emit('pause');
          emit('ended');
        }
      },
      async play(){
        if (playing || disposed) return;
        const ticket = pending = {};
        if (ctx.state !== 'running') await options.resume();
        if (ticket !== pending || disposed) return;
        if (offset >= duration) offset=0;
        run();
        if (playing) { emit('play'); emit('playing'); }
      },
      pause(){
        const wasPlaying = playing;
        halt();
        if (wasPlaying) emit('pause');
      },
      dispose(){
        disposed=true;
        halt();
        cache.clear();
        split.disconnect();
        for (const node of gains) node.disconnect();
      },
    };
  }


  // LAN pages can run over plain HTTP. Use the built-in Web Audio nodes,
  // which do not need an AudioWorklet, a secure origin, or an external module.
  let context;
  function unlock() {
    try {
      if (!context || context.state === 'closed') {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return null;
        // Safari's default Web Audio session can follow the iPhone ringer
        // even while the playback clock advances. Select media playback
        // during the user's gesture, before opening the shared output.
        try {
          const session = navigator.audioSession;
          if (session && session.type !== 'playback') session.type = 'playback';
        } catch {} // An optional/readonly audio session must not block audio.
        // Some older implementations only accept a no-argument constructor.
        try { context = new Audio({latencyHint:'interactive'}); }
        catch (error) {
          if (error.name!=='TypeError' && error.name!=='NotSupportedError') throw error;
          context = new Audio();
        }
      }
      // This call must be inside the initial Sing or TV gesture on mobile.
      if (context.state !== 'running') Promise.resolve(context.resume()).catch(()=>{});
      return context;
    } catch { return null; }
  }

  function browser() {
    const ctx = unlock();
    if (!ctx) return null;
    const handheld = navigator.maxTouchPoints > 0;
    const small = navigator.deviceMemory ? navigator.deviceMemory <= 2 :
      navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= (handheld ? 4 : 2);
    const limit = (handheld ? 256 : 512) * MiB;
    const options = {
      ctx, limit, parallelLimit:handheld ? 0 : 192 * MiB,
      outputTime() {
        // currentTime is the render head, which may be ahead of what the
        // listener hears. Extrapolate the last reported output sample to now.
        const stamp = ctx.getOutputTimestamp?.();
        const head = ctx.currentTime;
        if (stamp?.contextTime > 0 && stamp.performanceTime > 0 && ctx.state === 'running') {
          const elapsed = (performance.now() - stamp.performanceTime) / 1000;
          if (elapsed >= 0 && elapsed < 1)
            return Math.min(head, stamp.contextTime + elapsed);
        }
        return head;
      },
      connect(backing, vocal) {
        backing.connect(ctx.destination);
        vocal.connect(ctx.destination);
      },
      async resume() {
        // Some autoplay policies leave resume() pending rather than rejecting.
        // Show the existing tap-to-start button instead of blocking the TV poll.
        let timer;
        try {
          await Promise.race([ctx.resume(), new Promise((_,reject)=>{
            timer = setTimeout(()=>reject(new Error('Audio gesture required')),800);
          })]);
          if (ctx.state !== 'running') throw new Error('Audio unavailable');
        } finally { clearTimeout(timer); }
      },
    };
    return (id, duration, element, signal) => {
      if (!Number.isFinite(duration) || duration <= 0 || duration > 720) return null;
      const rate = typeof OfflineAudioContext === 'undefined' ? ctx.sampleRate : STEM_RATE;
      if (small || duration * rate * 16 > limit) {
        if (!ctx.createChannelSplitter || !ctx.createChannelMerger || !ctx.createBuffer) return null;
        return rolling(id, duration, element, signal, options);
      }
      return load(id, duration, element, signal, options);
    };
  }

  // Some browser engines provide a writable MediaStream even when an
  // AudioContext is unavailable. The media element remains the lyric clock.
  function device(id, duration, media, fallback) {
    if (!window.MediaStreamTrackGenerator || !window.AudioData || !window.Worker ||
        !window.MediaStream || !('srcObject' in media) ||
        !Number.isFinite(duration) || !(duration > 0)) return null;
    let worker, track, base=0, head=0, level=0, ended=false, disposed=false, timer;
    function close() {
      clearTimeout(timer);
      worker?.terminate();
      track?.stop();
      worker = track = null;
    }
    function failed() {
      if (!disposed && worker) fallback(true);
    }
    function open(at) {
      close();
      ended = false;
      const frames = Math.round(duration * STEM_RATE);
      const cursor = Math.max(0, Math.min(frames-1, Math.round(at*STEM_RATE)));
      base = head = cursor / STEM_RATE;
      try {
        track = new MediaStreamTrackGenerator({kind:'audio'});
        worker = new Worker('/mix-worker.js');
        media.removeAttribute('src');
        media.srcObject = new MediaStream([track]);
        const current = worker;
        const finish = (remaining=50) => {
          if (worker !== current || media.paused) return;
          // A stream clock can stop on the beginning of the last packet.
          if (remaining && base + media.currentTime + .005 < duration) {
            timer = setTimeout(() => finish(remaining-1), 10);
            return;
          }
          ended = true;
          head = duration;
          media.pause();
          close();
          media.dispatchEvent(new Event('ended'));
        };
        worker.onerror = worker.onmessageerror = () => { if (worker === current) failed(); };
        worker.onmessage = ({data}) => {
          if (worker !== current) return;
          clearTimeout(timer);
          if (data.error) return failed();
          if (data.done) return finish();
          if (data.sent > STEM_RATE && Math.abs(data.sent / STEM_RATE - media.currentTime) > .5)
            return failed();
          timer = setTimeout(failed, 1600);
        };
        timer = setTimeout(failed, 4000);
        worker.postMessage({id, frames, cursor, level, stream:track.writable}, [track.writable]);
        return true;
      } catch {
        close();
        return false;
      }
    }
    media.addEventListener('error', failed);
    return {
      paired:true, deviceMix:true, duration, seeking:false,
      get volume(){return media.volume;}, set volume(v){media.volume=v;},
      get muted(){return media.muted;}, set muted(v){media.muted=v;},
      get paused(){return media.paused;},
      get ended(){return ended;},
      get currentTime(){return worker ? Math.min(duration, base + media.currentTime) : head;},
      set currentTime(t){
        ended=false;
        if (media.paused) {head=t;return;}
        if (!open(t)) return fallback(true);
        const current=worker;
        media.play().catch(e=>{
          if (current===worker && e.name!=='AbortError') failed();
        });
      },
      setVocal(value){
        level=value;
        worker?.postMessage({level});
      },
      async play(){
        if (disposed || worker) return;
        if (!open(ended || head>=duration ? 0 : head)) return fallback(true);
        const current=worker;
        try { await media.play(); }
        catch (error) {
          if (worker !== current) return;
          close();
          if (error.name==='NotAllowedError') throw error;
          return fallback(true);
        }
      },
      pause(){
        head=this.currentTime;
        media.pause();
        close();
      },
      dispose(){
        disposed=true;
        media.removeEventListener('error', failed);
        media.pause();
        close();
        media.srcObject=null;
      },
    };
  }


  // If the device can edit a MediaSource queue, replace the future of
  // one stereo track. The already buffered audio stays playable throughout.
  function buffered(id, duration, media, fallback) {
    const mime='audio/mp4; codecs="flac"';
    if (!window.MediaSource?.isTypeSupported?.(mime) || !window.Worker ||
        !Number.isFinite(duration) || duration<=0 || duration>720) return null;
    const total=Math.round(duration*STEM_RATE), block=STEM_RATE/100;
    // On the tested decoder, the first ~300 ms can already be in the
    // output queue. Start the ramp one packet beyond that boundary.
    const decoderLead=.31;
    let active, head=0, level=0, dirty=false, disposed=false;
    function close(){
      if (!active) return;
      const {worker,url,timer,timeout,watch}=active;
      active=null;
      clearTimeout(timer);
      clearTimeout(timeout);
      clearTimeout(watch);
      worker?.terminate();
      if (url) URL.revokeObjectURL(url);
    }
    function failed(){
      if (!disposed && active) fallback(!media.paused || !!media.error);
    }
    function playback(event){
      if (!active) return;
      clearTimeout(active.watch);
      if ((event.type==='play' || event.type==='waiting') && !media.paused) {
        active.watch=setTimeout(failed,4000);
        active.update();
      }
    }
    function open(at){
      close();
      const base=Math.min(total-1,Math.max(0,Math.round(at*STEM_RATE)));
      const size=total-base;
      head=base/STEM_RATE;
      dirty=false;
      const session=active={};
      const current=()=>session===active;
      const fail=()=>{if(current()) failed();};
      try {
        const source=new MediaSource();
        const worker=session.worker=new Worker('/mix-buffer.js');
        let sb, end=0, mixed=level, pending, lastChange=-Infinity, trimmed=0;
        function request(msg){
          pending=msg;
          session.timeout=setTimeout(fail,4000);
          worker.postMessage(msg);
        }
        function update(){
          if(!current() || !sb || pending || sb.updating || source.readyState!=='open') return;
          clearTimeout(session.timer);
          try {
            const now=media.currentTime;
            const left=end/STEM_RATE-now;
            if(end===size && left<decoderLead) {
              source.endOfStream();
              return;
            }
            if(now-trimmed>5) {
              trimmed=now-2;
              sb.remove(0,trimmed);
              return;
            }
            // Reset the gain envelope only on a packet boundary. Allow
            // for samples already copied from the queue by the decoder.
            const changed=mixed!==level && performance.now()-lastChange>=40;
            const from=changed ? Math.min(end, Math.ceil((now+decoderLead)*100)*block) : end;
            if(from<end || (end<size && left<.65)){
              const stop=Math.min(size,Math.max(end,Math.ceil((now+1)*100)*block));
              if(mixed!==level) lastChange=performance.now();
              request({start:from,stop,before:end?mixed:level,level});
            } else if (!media.paused) {
              session.timer=setTimeout(update,mixed!==level ? 20 : 80);
            }
          } catch { fail(); }
        }
        session.update=update;
        worker.onerror=worker.onmessageerror=fail;
        worker.onmessage=({data})=>{
          if(!current())return;
          if(data.error)return fail();
          try {
            clearTimeout(session.timeout);
            if(pending.stop){
              end=pending.stop;
              mixed=pending.level;
            }
            pending=null;
            sb.appendBuffer(data.bytes);
            session.timeout=setTimeout(fail,4000);
          } catch { fail(); }
        };
        session.timeout=setTimeout(fail,4000);
        source.onsourceopen=()=>{
          if(!current() || sb)return;
          try {
            clearTimeout(session.timeout);
            sb=source.addSourceBuffer(mime);
            sb.onerror=fail;
            sb.onupdateend=()=>{
              if(!current()) return;
              clearTimeout(session.timeout);
              update();
            };
            source.duration=size/STEM_RATE;
            request({id,base,total});
          } catch { fail(); }
        };
        media.src=session.url=URL.createObjectURL(source);
        media.load();
        return true;
      } catch {
        close();
        return false;
      }
    }
    if (!open(0)) return null;
    media.addEventListener('error',failed);
    const events=['play','playing','waiting','pause'];
    for (const event of events) media.addEventListener(event,playback);
    return {
      paired:true, bufferedMix:true, duration,
      get volume(){return media.volume;}, set volume(v){media.volume=v;},
      get muted(){return media.muted;}, set muted(v){media.muted=v;},
      get paused(){return media.paused;},
      get ended(){return media.ended;},
      get seeking(){return media.seeking;},
      get currentTime(){return Math.min(duration,head+(active?media.currentTime:0));},
      set currentTime(t){
        const playing=!media.paused;
        if(!open(t)) return fallback(playing);
        const ticket=active;
        if(playing)media.play().catch(e=>{if(active===ticket && e.name!=='AbortError')failed();});
      },
      setVocal(value){
        if(level===value || disposed)return;
        level=value;
        if(media.paused)dirty=true;
        else active?.update();
      },
      async play(){
        if(disposed)return;
        if((media.ended || dirty) && !open(media.ended?0:this.currentTime))return fallback(true);
        const ticket=active;
        try {await media.play();}
        catch(e){
          if(ticket!==active)return;
          if(e.name==='NotAllowedError') throw e;
          return fallback(true);
        }
      },
      pause(){media.pause();},
      dispose(){
        disposed=true;
        media.removeEventListener('error',failed);
        for (const event of events) media.removeEventListener(event,playback);
        close();
        media.pause();
        media.removeAttribute('src');
        media.load();
      },
    };
  }


  // No AudioContext: receive a single paced stereo WAV. The server mixes
  // upcoming frames without replacing the media element or its decoder.
  function live(id, duration, media, token, post, fallback) {
    if (!Number.isFinite(duration) || duration <= 0) return null;
    // The WAV prefix is skipped before playback, including on seeks.
    // It satisfies the decoder probe without buffering old song levels.
    let preroll=Math.round(STEM_RATE * 1.15);
    let base=0, channel, serial=0, seq=0, level=0, disposed=false;
    let timer, startup, last=0, dirty=false, failures=0, advancing=false, stalls=0;
    // 'playing' can precede the first output sample. Report when the
    // playhead really moves, so startup time isn't added to the buffer.
    function observeStart(remaining) {
      if (disposed || !advancing || media.paused) return;
      if (media.currentTime > preroll/STEM_RATE+.04) send();
      else if (remaining) startup=setTimeout(()=>observeStart(remaining-1),16);
    }
    const events = ['play','playing','pause','timeupdate','waiting','loadedmetadata','error'];
    function status(event) {
      if (disposed || !channel) return;
      if (event.type === 'error') {
        if (media.error) fallback();
        return;
      }
      // A paused decoder can require more bytes before firing 'playing'.
      // Restart the producer on 'play' as soon as its request exists.
      if (event.type === 'play' && !media.readyState) return;
      if (event.type === 'loadedmetadata') {
        if (preroll && media.currentTime < preroll/STEM_RATE-.001) {
          try { media.currentTime=preroll/STEM_RATE; }
          catch { return unprimed(); }
        }
        if (!media.paused) return;
      }
      if (event.type === 'waiting') {
        if (!advancing || media.paused) return;
        stalls = Math.min(3,stalls+1);
        advancing = false;
      }
      if (event.type === 'playing') {
        if (preroll && media.currentTime < preroll/STEM_RATE-.01) return unprimed();
        advancing = true;
        clearTimeout(startup);
        if (preroll && media.currentTime <= preroll/STEM_RATE+.04)
          startup=setTimeout(()=>observeStart(10),16);
      }
      if (event.type === 'pause') advancing = false;
      if (event.type === 'timeupdate' && (!advancing || media.paused || performance.now()-last < 1250)) return;
      send();
    }
    function send() {
      clearTimeout(timer);
      if (disposed || !channel || media.ended) return;
      const key = channel, number = ++seq;
      last = performance.now();
      post('mix/' + id + '/' + key, {
        seq:number, level, position:media.currentTime, playing:!media.paused, stalls,
      }).then(reply=>{
        if (disposed || channel !== key || seq !== number) return;
        if (reply.active) failures=0;
        else if (media.readyState >= 2) failed();
      },()=>{
        if (!disposed && channel === key && seq === number) failed();
      });
    }
    function failed() {
      if (++failures >= 3) fallback();
      else timer = setTimeout(send, 250);
    }
    function unprimed() {
      const playing=!media.paused;
      preroll=0;
      open(base);
      if (playing) media.play().catch(()=>{if (!disposed) fallback();});
    }
    function open(at) {
      clearTimeout(timer);
      clearTimeout(startup);
      channel = token + '-' + (++serial);
      const sample = Math.max(0, Math.min(Math.round(duration * STEM_RATE)-1, Math.round(at*STEM_RATE)));
      base = sample/STEM_RATE;
      dirty = false;
      advancing = false;
      failures = 0;
      last = performance.now();
      media.src = '/media/' + id + '/live/' + channel + '.wav?base=' + sample +
        '&preroll=' + preroll + '&level=' + level;
      media.load();
      if (preroll) {
        try { media.currentTime=preroll/STEM_RATE; }
        catch { unprimed(); }
      }
    }
    for (const event of events) media.addEventListener(event, status);
    open(0);
    return {
      paired:true, liveMix:true, duration,
      get volume(){return media.volume;}, set volume(v){media.volume=v;},
      get muted(){return media.muted;}, set muted(v){media.muted=v;},
      get paused(){return media.paused;},
      get ended(){return media.ended;},
      get seeking(){return media.seeking;},
      get currentTime(){return Math.min(duration,base+Math.max(0,media.currentTime-preroll/STEM_RATE));},
      set currentTime(t){
        const playing=!media.paused;
        open(t);
        if (playing) media.play().catch(e=>{
          if (!disposed && e.name!=='AbortError') media.dispatchEvent(new Event('nabis-buffer-error'));
        });
      },
      setVocal(value){
        const next=Math.round(value*100);
        if (level === next || disposed) return;
        level=next;
        // Already queued frames cannot be changed while paused. Rebuild only
        // on resume, never on a volume change during playback.
        if (media.paused) {dirty=true;return;}
        clearTimeout(timer);
        const delay=20-(performance.now()-last);
        if (delay<=0) send();
        else timer=setTimeout(send,delay);
      },
      async play(){
        if (disposed) return;
        if (media.ended) open(0);
        else if (dirty) open(this.currentTime);
        await media.play();
      },
      pause(){media.pause();},
      dispose(){
        disposed=true;
        clearTimeout(timer);
        clearTimeout(startup);
        for (const event of events) media.removeEventListener(event,status);
        media.pause();
        media.removeAttribute('src');
        media.load();
      },
    };
  }

  return {load, browser, unlock, device, buffered, live};
})();
