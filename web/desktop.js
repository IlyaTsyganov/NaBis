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

  // Keep the serial countdown and slot parity, but treat concurrent phrases
  // as a single interval on that clock. Each voice advances on its own.
  function timeline(display, sections) {
    if (!sections?.length) {
      const rows = splitRests(display);
      return {rows, serial:rows, indices:null, parts:null};
    }
    const rows = [], serial = [], indices = [], parts = new Map();
    const starts = new Map(sections.map(([i,a,b])=>[i,[a,b]]));
    for (let i=0; i<display.length;) {
      const sizes=starts.get(i);
      if (!sizes) {
        for (const row of splitRests([display[i++]])) {
          indices.push(rows.length); rows.push(row); serial.push(row);
        }
        continue;
      }
      const lanes=sizes.map(n=>{
        const lane=splitRests(display.slice(i,i+n));
        i+=n;
        return lane.map(row=>rows.push(row)-1);
      });
      const first=lanes[0][0];
      const last=lanes.map(lane=>rows[lane.at(-1)].at(-1)).sort((a,b)=>b[2]-a[2])[0];
      parts.set(serial.length,lanes);
      indices.push(first);
      serial.push([rows[first][0],last]);
    }
    return {rows,serial,indices,parts};
  }

  function partsAt(plan,time) {
    const cue=cueAt(plan.serial,time);
    if (!plan.parts) return cue;
    const current=cue.slots[cue.active], lanes=plan.parts.get(current);
    const slots=cue.slots.map(i=>plan.indices[i]??-1);
    if (!lanes) return {...cue,slots};
    const singing=[false,false];
    lanes.forEach((lane,n)=>{
      const slot=(cue.active+n)%2;
      slots[slot]=-1;
      for(let j=0;j<lane.length;j++){
        const idx=lane[j], row=plan.rows[idx], end=row.at(-1)[2];
        const next=plan.rows[lane[j+1]]?.[0][1]??Infinity;
        if(time>=end+Math.min(.24,Math.max(0,(next-end)*.4)))continue;
        if(time>=row[0][1]-3 || (!n && !j)){
          slots[slot]=idx;
          singing[slot]=time>=row[0][1];
        }
        break;
      }
    });
    if(slots[1-cue.active]<0 && cue.slots[1-cue.active]>=0 &&
       time>=plan.serial[current].at(-1)[2]-2)
      slots[1-cue.active]=plan.indices[cue.slots[1-cue.active]];
    return {...cue,slots,singing};
  }

  const elements = ['current', 'upcoming'].map(id => document.getElementById(id));
  document.documentElement.classList.add('winPlayer');
  let source, plan, rows = [], visible = [-1, -1];
  function measure() {
    if (window.NaBisSidebar) return;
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
      if (row[0].length > 3) renderLyricRow(test, row);
      else test.textContent = row.map(w => w[0]).join(' ');
      ruler.append(test);
    }
    element.parentNode.append(ruler);
    const measured = ruler.getBoundingClientRect().width;
    const natural = parseFloat(getComputedStyle(element).fontSize);
    ruler.remove();
    const width = element.parentNode.clientWidth || innerWidth;
    const size = Math.min(natural, width * .89 * 100 / Math.max(1, measured));
    element.style.fontSize = elements[1].style.fontSize = size + 'px';
  }
  // Keep the text at its design size. Cache glyph positions once per row.
  // Scrolling the shared word container also keeps its reading in lockstep.
  const lines = new WeakMap();
  let slotObserver;
  function prepareLine(element) {
    if (!slotObserver && typeof ResizeObserver !== 'undefined') {
      slotObserver = new ResizeObserver(entries => {
        for (const {target, contentRect} of entries) {
          const line = lines.get(target);
          if (!line) continue;
          // A phone rotation or a drawer can change both the visible slot
          // and the glyph widths. Keep width-only resizes cheap.
          if (target.clientHeight !== line.height && target.children.length) {
            prepareLine(target);
          } else line.available = Math.round(contentRect.width);
        }
      });
      elements.forEach(el=>slotObserver.observe(el));
    }
    const rtl = getComputedStyle(element).direction === 'rtl';
    const words = Array.from(element.children, word => {
      const width = word.offsetWidth;
      return {x:rtl ? element.clientWidth - word.offsetLeft - width : word.offsetLeft, width};
    });
    const last = words.at(-1);
    lines.set(element,{words,rtl,width:last ? last.x + last.width : 0,
      available:element.clientWidth,height:element.clientHeight,offset:0});
    element.scrollLeft = 0;
  }
  function followLine(element, row, time) {
    const line = lines.get(element);
    const {available} = line;
    if (!available) return;
    let offset = 0;
    if (line.width > available) {
      let i = 0;
      while (i+1 < row.length && time >= row[i+1][1]) i++;
      const word = line.words[i];
      const head = word.x + word.width * (element.children[i]._progress || 0);
      offset = Math.round(Math.max(0, Math.min(line.width - available, head - available * .42)));
    }
    const leading = offset > 1, trailing = offset + available < line.width - 1;
    if (line.leading !== leading || line.trailing !== trailing) {
      element.classList.toggle('moreLeft',line.rtl ? trailing : leading);
      element.classList.toggle('moreRight',line.rtl ? leading : trailing);
      line.leading = leading;
      line.trailing = trailing;
    }
    if (line.offset === offset) return;
    element.scrollLeft = line.rtl ? -offset : offset;
    line.offset = offset;
  }
  // Pasting into the drawer can stall WebKit before the input event even
  // reaches us. Let the compositor carry the mask through that interval.
  // Equal and opposite translations keep the glyphs fixed. Both layers
  // follow the same measured syllable edges as the normal per-frame mask.
  function sweepFrames(start, end, cuts, edges, direction) {
    const frames = [];
    function point(t, fraction) {
      const offset = Math.min(1, Math.max(0, (t-start)/(end-start)));
      const transform = `translateX(${direction*(1-fraction)*100}%)`;
      const last = frames.at(-1);
      if (last && last.offset === offset && last.transform === transform) return;
      frames.push({offset,transform});
    }
    point(start,0);
    if (cuts) cuts.forEach(([a,b],i)=>{
      point(a,edges[i]);
      point(b,edges[i+1]);
    });
    point(end,1);
    return frames;
  }
  function sweepWord(word, record, time, clock) {
    const [,start,end,reading,cuts] = record;
    const moving = clock != null && time >= start-.15 && time < end && end > start;
    const origin = clock - 1000*(time-start);
    if (word._sweep) {
      if (moving && Math.abs(word._sweep.origin-origin)<20) return;
      for (const {part,mask,animations} of word._sweep.layers) {
        animations.forEach(a=>a.cancel());
        mask.remove();
        part.classList.remove('movingInk');
      }
      word._sweep = null;
    }
    if (!moving || word._staticInk) return;
    const layers = [];
    const parts = word._stops || (reading == null ? [{part:word}] : Array.from(word.children,part=>({part})));
    try {
      for (const {part,edges} of parts) {
        const mask = document.createElement('span'), ink = document.createElement('span');
        const animations = [];
        layers.push({part,mask,animations});
        mask.className = 'inkMask';
        mask.setAttribute('aria-hidden','true');
        ink.dataset.ink = part.dataset.word;
        mask.append(ink);
        part.append(mask);
        part.classList.add('movingInk');
        for (const [node,sign] of [[mask,-1],[ink,1]]) {
          const animation = node.animate(sweepFrames(start,end,cuts,edges,sign),
            {duration:1000*(end-start),fill:'both'});
          animations.push(animation);
          animation.startTime = origin;
        }
      }
      word._sweep = {origin,layers};
    } catch {
      // Unsupported animation timing or malformed cuts use the original mask.
      word._staticInk = true;
      word._sweep = {origin,layers};
      sweepWord(word,record,time,null);
    }
  }
  function draw(song, time, invalid, showCounter) {
    const display = song.playback_lines || song.timed_lines || song.lines;
    const changed = display !== source;
    if (changed) {
      source = display;
      elements[0].parentNode.classList.toggle('parallel', !!song.playback_lines);
      plan = timeline(source, song.voice_sections);
      rows = plan.rows;
    }
    if (changed || invalid) {
      measure();
      visible = [-2, -2];
    }
    if (!rows.length) {
      if (changed || invalid) {
        elements.forEach((element, index) => {
          element.classList.remove('preview');
          element.classList.remove('moreLeft','moreRight');
          element.textContent = index ? song.artist : song.title;
        });
        showCounter(null, tr('ИНСТРУМЕНТАЛ'));
      }
      return;
    }
    const {slots, active, rest, singing} = partsAt(plan, time);
    showCounter(rest);
    elements.forEach((element, index) => {
      const next = slots[index];
      const row = rows[next];
      if (visible[index] !== next) {
        visible[index] = next;
        renderLyricRow(element, row);
        if (window.NaBisSidebar && row) prepareLine(element);
        else if (window.NaBisSidebar) {
          lines.delete(element);
          element.classList.remove('moreLeft','moreRight');
        }
      }
      if (!row) return;
      element.classList.toggle('preview', singing ? !singing[index] : index !== active);
      const clock = window.NaBisSidebar?.open?.() && audio.paired && !audio.paused &&
        !lines.get(element)?.rtl ? document.timeline?.currentTime : null;
      row.forEach((record, i) => {
        const word = element.children[i];
        paintWord(word, record, time);
        if (clock != null || word._sweep) sweepWord(word,record,time,clock);
      });
      if (window.NaBisSidebar) followLine(element,row,time);
    });
  }
  // The shared renderer does not opt a LAN page into the native audio graph.
  // Keep the existing paired, rolling and fallback clocks in pair.js.
  if (document.body?.dataset?.lan != null) {
    window.NaBisLyrics = {draw, cueAt, splitRests, timeline, partsAt};
    return;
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
  async function loadPair(id, duration, element, signal) {
    if (!output) return null;
    return window.NaBisPair.load(id, duration, element, signal, {
      ctx:audioContext(),
      connect(backing, vocal) {
        activeBacking = backing;
        backing.connect(effect || output);
        vocal.connect(output);
      },
      release(backing) {
        if (activeBacking === backing) activeBacking = null;
      },
    });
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
  return {draw, cueAt, splitRests, timeline, partsAt, attach, balance, audioContext, prepareAudio, loadPair};
})();
