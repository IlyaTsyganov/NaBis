'use strict';

// The desktop player has two fixed lyric slots. A line keeps its slot from
// preview through the last syllable, even on a seek or a font reload.
window.NaBisDesktop = (() => {
  const GAP = 5, epsilon = 1e-6;
  function splitRests(lines) {
    const rows = [];
    for (const line of lines) {
      let row = [];
      for (const w of line) {
        if (row.length && w[1] - row.at(-1)[2] >= GAP - epsilon) {
          rows.push(row);
          row = [];
        }
        row.push(w);
      }
      if (row.length) rows.push(row);
    }
    return rows;
  }

  function cueAt(rows, time) {
    let lo = 0, hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const end = rows[mid].at(-1)[2];
      const gap = mid + 1 < rows.length ? rows[mid+1][0][1] - end : 0;
      // Briefly leave the completed line in view through a breath. Never
      // delay the next entrance or move the countdown at a long break.
      const hold = gap >= GAP - epsilon ? 0 : Math.min(.2, Math.max(0, gap));
      if (time >= end + hold) lo = mid + 1;
      else hi = mid;
    }
    const idx = lo;
    const slots = [-1, -1];
    if (idx === rows.length) return {slots, active: -1, rest: null};
    const start = rows[idx][0][1];
    const previous = idx ? rows[idx - 1].at(-1)[2] : 0;
    const longGap = start - previous >= GAP - epsilon;
    if (longGap && time < start - GAP - epsilon) return {slots, active: -1, rest: null};
    const remaining = start - time;
    const rest = longGap && remaining > epsilon
      ? {seconds: Math.min(GAP, Math.ceil(remaining - epsilon)), fraction: Math.min(1, remaining / GAP)}
      : null;
    const active = idx % 2;
    slots[active] = idx;
    if (rows[idx + 1] && rows[idx + 1][0][1] - rows[idx].at(-1)[2] < GAP - epsilon)
      slots[1 - active] = idx + 1;
    return {slots, active, rest};
  }

  const elements = ['current', 'upcoming'].map(id => document.getElementById(id));
  document.documentElement.classList.add('winPlayer');
  let source, rows = [], visible = [-1, -1];
  function measure() {
    // Use the actual Manrope glyphs, spacing and viewport. Both slots share
    // a size for the whole song so a newly previewed line never moves its peer.
    const element = elements[0];
    element.style.fontSize = elements[1].style.fontSize = '';
    if (!rows.length) return;
    const ruler = element.cloneNode(false);
    ruler.removeAttribute('id');
    ruler.className = 'lyricRuler';
    for (const row of rows) {
      const test = document.createElement('div');
      test.textContent = row.map(w => w[0]).join(' ');
      ruler.append(test);
    }
    element.parentNode.append(ruler);
    const measured = ruler.getBoundingClientRect().width;
    const natural = parseFloat(getComputedStyle(element).fontSize);
    ruler.remove();
    const size = Math.min(natural, innerWidth * .89 * 100 / Math.max(1, measured));
    element.style.fontSize = elements[1].style.fontSize = size + 'px';
  }
  function draw(song, time, invalid, showCounter) {
    const changed = song.lines !== source;
    if (changed) {
      source = song.lines;
      rows = splitRests(source);
      visible = [-2, -2];
    }
    if (changed || invalid) measure();
    if (!rows.length) {
      if (changed || invalid) {
        elements.forEach((element, index) => {
          element.classList.remove('preview');
          element.textContent = index ? song.artist : song.title;
        });
        showCounter(null, tr('ИНСТРУМЕНТАЛ'));
      }
      return;
    }
    const {slots, active, rest} = cueAt(rows, time);
    showCounter(rest);
    elements.forEach((element, index) => {
      const next = slots[index];
      const row = rows[next];
      if (visible[index] !== next) {
        visible[index] = next;
        element.replaceChildren();
        row?.forEach(([word], i) => {
          const span = document.createElement('span');
          span.textContent = span.dataset.word = word;
          if (i) element.append(' ');
          element.append(span);
        });
      }
      if (!row) return;
      element.classList.toggle('preview', index !== active);
      row.forEach(([, start, end], i) => {
        const word = element.children[i];
        const f = Math.max(0, Math.min(1, (time - start) / Math.max(.001, end - start)));
        if (word._f !== f) {
          word._f = f;
          word.style.setProperty('--rest', (100 - f * 100) + '%');
        }
      });
    });
  }
  // Connect the two existing local media elements once. During worklet
  // startup or failure the graph has a direct, audible path to the output.
  let context, output, effect, modules;
  // The Sing button can sound before the first track is attached.
  function audioContext() {
    return context ??= new AudioContext({latencyHint: 'interactive'});
  }
  function prepareAudio() {
    // Use one context in WebView2 and WKWebView. A missing worklet leaves
    // the corresponding direct connection intact, including on older WebKit.
    if (!modules) {
      const load = async name => {
        try {
          await audioContext().audioWorklet.addModule('/' + name + '.js');
          return true;
        } catch { return false; }
      };
      modules = {limiter:load('limiter'), bass:load('bass')};
    }
    return modules;
  }
  // Two native media clocks can drift apart after a seek or mid-phrase
  // vocal toggle. For local stems, schedule both from one audio clock once.
  let activeBacking;
  // audio_engine.encode writes stereo 44.1 kHz MP3s up to 12 minutes long.
  // Keep the *decoded* pair at source rate even on 96/192 kHz outputs.
  // Two 12-minute stereo float buffers take ~485 MiB at that rate.
  const STEM_RATE = 44100, MAX_PAIR_BYTES = 512 * 1024 * 1024;
  async function loadPair(id, duration, element, signal) {
    const ctx = audioContext();
    if (!output || !Number.isFinite(duration) || duration <= 0 || duration > 12 * 60) return null;
    const decoder = ctx.sampleRate === STEM_RATE || typeof OfflineAudioContext === 'undefined'
      ? ctx : new OfflineAudioContext(2, 1, STEM_RATE);
    const estimate = duration * decoder.sampleRate * 4 * Float32Array.BYTES_PER_ELEMENT;
    if (estimate > MAX_PAIR_BYTES) return null;
    function checkActive() {
      if (signal.aborted) throw new Error('Cancelled');
    }
    async function read(name) {
      checkActive();
      const response = await fetch('/media/' + id + '/' + name + '.mp3', {signal});
      if (!response.ok) throw new Error('Missing local stem');
      const bytes = await response.arrayBuffer();
      checkActive();
      const buffer = await decoder.decodeAudioData(bytes);
      checkActive();
      return buffer;
    }
    // Avoid overlapping two large decoder scratch allocations. Playback
    // still uses the same live context and a single scheduled start time.
    const buffers = estimate > 256 * 1024 * 1024
      ? [await read('music'), await read('vocal')]
      : await Promise.all([read('music'), read('vocal')]);
    if (buffers.some(b => Math.abs(b.duration - duration) > .15) ||
        Math.abs(buffers[0].length - buffers[1].length) > 1 ||
        buffers.some(b => b.sampleRate !== decoder.sampleRate || b.numberOfChannels > 2) ||
        buffers.reduce((sum,b) => sum + b.length * b.numberOfChannels * 4, 0) > MAX_PAIR_BYTES) return null;
    const gains = [ctx.createGain(), ctx.createGain()];
    activeBacking = gains[0];
    gains[0].connect(effect || output);
    gains[1].connect(output);
    let volume = element.volume, muted = element.muted, level = 0;
    let offset = 0, start = 0, sources, ended = false, pending = 0, disposed = false;
    gains[0].gain.value = muted ? 0 : volume;
    gains[1].gain.value = 0;
    function mix() {
      const master = muted ? 0 : volume;
      gains[0].gain.setTargetAtTime(master, ctx.currentTime, .008);
      gains[1].gain.setTargetAtTime(master * level, ctx.currentTime, .008);
    }
    function position() {
      return sources ? Math.min(duration, offset + Math.max(0, ctx.currentTime - start)) : offset;
    }
    function emit(name) { element.dispatchEvent(new Event(name)); }
    function halt() {
      if (!sources) return;
      offset = position();
      for (const source of sources) {
        source.onended = null;
        source.stop();
        source.disconnect();
      }
      sources = null;
    }
    function run() {
      ended = false;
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
      for (const source of pair) source.start(start, offset);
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
        if (ctx.state !== 'running') await ctx.resume();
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
        if (activeBacking === gains[0]) activeBacking = null;
      },
    };
  }

  function balance(level) {
    if (!output) return;
    output.gain.setTargetAtTime(1 / (1 + .43 * level), context.currentTime, .02);
  }
  function attach(audio, voice, failed) {
    if (output) {
      if (context.state === 'suspended') context.resume().catch(failed);
      return;
    }
    try {
      audioContext();
      output = context.createGain();
      output.connect(context.destination);
      const backing = context.createMediaElementSource(audio);
      backing.connect(output);
      context.createMediaElementSource(voice).connect(output);
      context.resume().catch(failed);
      const loaded = prepareAudio();
      loaded.limiter.then(ok => {
        if (!ok) return failed();
        const limiter = new AudioWorkletNode(context, 'stereo-ceiling', {outputChannelCount:[2]});
        limiter.connect(context.destination);
        output.connect(limiter);
        output.disconnect(context.destination);
        limiter.onprocessorerror = () => {
          output.disconnect(limiter);
          limiter.disconnect();
          output.connect(context.destination);
          failed();
        };
      }).catch(failed);
      loaded.bass.then(ok => {
        if (!ok) return failed();
        effect = new AudioWorkletNode(context, 'bass-contour', {outputChannelCount: [2]});
        effect.connect(output);
        backing.connect(effect);
        backing.disconnect(output);
        if (activeBacking) {
          activeBacking.connect(effect);
          activeBacking.disconnect(output);
        }
        effect.onprocessorerror = () => {
          backing.disconnect(effect);
          effect.disconnect();
          backing.connect(output);
          if (activeBacking) {
            activeBacking.disconnect();
            activeBacking.connect(output);
          }
          effect = null;
          failed();
        };
      }).catch(failed);
    } catch { failed(); }
  }
  return {draw, cueAt, splitRests, attach, balance, audioContext, prepareAudio, loadPair};
})();
