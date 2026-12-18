// Practice v2 keeps the original pixels. Only the order of the buttons changes.
(function (root) {
  'use strict';
  const letters = 'ABCDEF';
  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  // Half-open intervals of occupied rows / columns.
  function runs(start, end, occupied, bridge = 0) {
    const result = [];
    for (let i = start; i < end; i++) {
      if (!occupied(i)) continue;
      const last = result.at(-1);
      if (last && i - last.end <= bridge) last.end = i + 1;
      else result.push({start:i, end:i + 1});
    }
    return result;
  }

  // Compare just the printed label with common sans-serif glyphs. A missing
  // letter must never shift the identity of the following answers.
  function signature(ink, left, top, right, bottom) {
    const bits = [];
    for (let y = 0; y < 16; y++) for (let x = 0; x < 12; x++) {
      bits.push(ink(left + Math.floor((x+.5)*(right-left)/12),
                    top + Math.floor((y+.5)*(bottom-top)/16)));
    }
    return bits;
  }
  let samples;
  function templates() {
    if (samples) return samples;
    const c = canvas(48, 48), ctx = c.getContext('2d', {willReadFrequently:true});
    samples = [];
    for (const font of ['36px Arial','36px Segoe UI','bold 36px Arial']) {
      for (const letter of letters) {
        ctx.clearRect(0,0,48,48);
        ctx.font = font;
        ctx.fillText(letter, 3, 38);
        const data = ctx.getImageData(0,0,48,48).data;
        const ink = (x,y) => data[4*(y*48+x)+3] > 100;
        const cols = runs(0,48,x=>runs(0,48,y=>ink(x,y)).length);
        const rows = runs(0,48,y=>runs(0,48,x=>ink(x,y)).length);
        samples.push({letter,bits:signature(ink,cols[0].start,rows[0].start,cols.at(-1).end,rows.at(-1).end)});
      }
    }
    return samples;
  }
  function readLetter(bits) {
    let best = .255, match = null;
    for (const sample of templates()) {
      let different = 0;
      for (let i=0; i<bits.length; i++) if (bits[i] !== sample.bits[i]) different++;
      if (different/bits.length < best) {
        best = different/bits.length;
        match = sample.letter;
      }
    }
    return match;
  }

  async function split(blob, options, cacheKey, inferCount=false) {
    if (!blob || options.length < 2 || options.join('') !== letters.slice(0,options.length)) return null;
    const image = await createImageBitmap(blob);
    const w = image.width, h = image.height;
    if (w*h > 16000000) {image.close(); return null;}
    const source = canvas(w,h), ctx = source.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,w,h);
    ctx.drawImage(image,0,0);
    image.close();
    const pixels = ctx.getImageData(0,0,w,h).data;
    const ink = (x,y) => pixels[4*(w*y+x)+1] < 160;
    const blue = (x,y) => {
      const i = 4*(w*y+x);
      return pixels[i+2]-pixels[i]>65 && pixels[i]<135;
    };
    const rowsAt = (left,right,top,bottom,bridge=0) => runs(top,bottom,y=>{
      for (let x=left;x<right;x++) if (ink(x,y)) return true;
      return false;
    },bridge);
    const colsAt = (left,right,top,bottom) => runs(left,right,x=>{
      for (let y=top;y<bottom;y++) if (ink(x,y)) return true;
      return false;
    });

    // A short blue rule marks the top bar in the exporter and FU screenshots.
    const rule = runs(0,Math.floor(h*.45),y=>blue(1,y),1).find(r=>r.end-r.start>=12);
    const quizlet = w===1040 && rule?.start===0 && rule.end===68 && blue(6,10);
    const top = rule?.end || 0;
    const left = quizlet ? 43 : 0;
    let body = left;
    // A separate radio column may contain a highlighted answer. Only remove it
    // if an uninterrupted white gutter separates it from the question.
    if (!quizlet && rule && rule.end-rule.start <= w*.042) {
      const gap = colsAt(0,Math.floor(w*.15),top+2,Math.floor(h*.8));
      const edge = gap.find((col,i)=>i && col.start>w*.095 && col.start-gap[i-1].end>w*.025 && gap[i-1].end<w*.09);
      if (edge) body = Math.floor(w*.09);
    }
    const lines = rowsAt(body,w,top,h,1).filter(r=>r.end-r.start>=3);
    const markers = [], markerLines = [];
    for (const line of lines) {
      const cols = colsAt(body,Math.floor(w*.45),line.start,line.end);
      if (cols.length<2) continue;
      const [glyph, dot, text] = cols;
      if (glyph.start>w*.33) continue;
      const glyphRows = rowsAt(glyph.start,glyph.end,line.start,line.end,2);
      if (glyphRows.length!==1) continue;
      const {start:y0,end:y1} = glyphRows[0], size = y1-y0;
      if (size<8 || size>w*.09 || glyph.end-glyph.start>1.35*size) continue;
      if (quizlet) {
        if (glyph.start<54 || glyph.end>78 || dot.start<88) continue;
      } else {
        if (!text || dot.end-dot.start>size*.4 || dot.start-glyph.end>size*.5 ||
            text.start-dot.end>size*2 || text.start-dot.end<2) continue;
        const dotRows = rowsAt(dot.start,dot.end,line.start,line.end);
        if (dotRows.length!==1 || dotRows[0].start<y0+size*.56 || Math.abs(dotRows[0].end-y1)>size*.3) continue;
      }
      markerLines.push({line,x:glyph.start});
      let letter = readLetter(signature(ink,glyph.start,y0,glyph.end,y1));
      // Small blurry B and D glyphs have similar outlines. Check for the
      // horizontal bar across the middle of B in the original resolution.
      if (letter==='D' || letter==='B') {
        const span=glyph.end-glyph.start;
        const middle=rowsAt(glyph.start+Math.floor(span*.4),glyph.start+Math.ceil(span*.6),
          y0+Math.floor(size*.35),y0+Math.ceil(size*.65));
        letter=middle.length?'B':'D';
      }
      if (letter) markers.push({letter,line,x:glyph.start,end:quizlet?86:dot.end,size});
    }
    // Some FU manifests have no option count and the importer defaults to four.
    // Infer a different count only for an uninterrupted, fully labelled column
    // with no further body lines that could be a missed option.
    const footerGap = seq => Math.max(48,seq[0].size*2.5);
    if (inferCount && rule && !quizlet && markers.length>=3 && markers.length!==options.length &&
        markers.every((m,i)=>m.letter===letters[i]) &&
        lines.slice(lines.indexOf(markers.at(-1).line)+1).every(l=>
          l.start>h*.9 && l.start-markers.at(-1).line.end>footerGap(markers) &&
          colsAt(body,w,l.start,l.end)[0].start < markers[0].x*.65)) {
      options=markers.map(m=>m.letter);
    }
    const matches = seq => seq.length===options.length && seq.every((m,i)=>
      m.letter===options[i] && Math.abs(m.x-seq[0].x)<Math.max(5,seq[0].size*.48) &&
      Math.abs(m.size-seq[0].size)<seq[0].size*.45);
    let seq = markers;
    if (!matches(seq)) {
      // For unusual fonts use OCR, requiring a complete sequence and an empty
      // horizontal cut between every pair of options, even beside diagrams.
      if (quizlet || !root.LocalOptionShuffler || markers.length>options.length) return null;
      const layout = await root.LocalOptionShuffler.analyzeBlob(cacheKey,blob);
      if (!layout?.ok || layout.w!==w || layout.h!==h || layout.letters.join('')!==options.join('')) return null;
      seq = layout.strips.map(s=>({
        letter:s.letter, x:s.lx0, end:s.lx1, size:s.ly1-s.ly0,
        line:lines.find(l=>l.start<=s.ly0+2 && l.end>=s.ly1-2)
      }));
      if (!matches(seq) || seq.some((m,i)=>!m.line || m.x<body || (i && m.line.start<=seq[i-1].line.end))) return null;
      for (const m of seq) {
        const cols = colsAt(body,w,m.line.start,m.line.end);
        if (!cols.length || Math.abs(cols[0].start-m.x)>m.size*.35) return null;
        const gap = cols.find((col,i)=>i && col.start>=m.end && col.start-m.end<m.size &&
          cols[i-1].end<=m.end+2 && col.start-cols[i-1].end>=2);
        if (!gap) return null;
        m.end = gap.start-1;
      }
    }
    const first = seq[0], last = seq.at(-1);
    // Reject extra option-like rows even if one of the glyphs was unreadable.
    if (markerLines.some(m=>m.line.start>=first.line.start &&
        Math.abs(m.x-first.x)<first.size*.5 && !seq.some(s=>s.line===m.line))) return null;
    if (markers.some(m=>!seq.some(s=>s.line===m.line && s.letter===m.letter))) return null;
    const stemRows = lines.filter(l=>l.end<first.line.start);
    if (!stemRows.length) return null;
    const pad = Math.max(3,Math.round(first.size*.35));
    const startOf = m => Math.floor((lines[lines.indexOf(m.line)-1].end+m.line.start)/2);
    const cuts = seq.map(startOf);
    let tail = last.line.end;
    for (const l of lines.slice(lines.indexOf(last.line)+1)) {
      if (quizlet && l.start>=h-48) break;
      if (l.start-tail>footerGap(seq)) {
        // Known bottom source / watermark. Other detached content is ambiguous.
        if (l.start<h*.88) return null;
        break;
      }
      tail = l.end;
    }
    cuts.push(Math.min(h,tail+pad));
    const crop = (x,y,right,bottom) => {
      const c = canvas(right-x,bottom-y);
      c.getContext('2d').drawImage(source,x,y,c.width,c.height,0,0,c.width,c.height);
      return c;
    };
    const stemLeft = Math.max(body,colsAt(body,w,stemRows[0].start,stemRows.at(-1).end)[0].start-pad);
    const stem = crop(stemLeft,Math.max(top,stemRows[0].start-pad),w,Math.min(cuts[0],stemRows.at(-1).end+pad));
    const answers = {};
    for (let i=0;i<seq.length;i++) {
      const m=seq[i], bottom=cuts[i+1];
      const content = colsAt(m.end,w,m.line.start,m.line.end);
      if (!content.length || content[0].start-m.end>m.size*4 || m.line.end-m.line.start>m.size*2.6) return null;
      const next = lines.filter(l=>l.start>=m.line.end && l.end<=bottom);
      if (next.some(l=>l.end-l.start>m.size*2.6)) return null;
      // Retain hanging indents or wrapped lines starting under the letter.
      const continuation = next.length ? colsAt(body,w,next[0].start,next.at(-1).end)[0].start : w;
      const x = Math.max(body,Math.min(content[0].start,continuation)-pad);
      const y = Math.max(cuts[i],m.line.start-pad);
      const end = Math.min(bottom,(next.at(-1)||m.line).end+pad);
      const c = crop(x,y,w,end);
      const paint = c.getContext('2d');
      if (x<m.end) {
        paint.fillStyle='#fff';
        paint.fillRect(0,0,m.end-x,m.line.end-y+1);
      }
      answers[m.letter]=c;
    }
    return {stem,answers,size:first.size};
  }

  // On narrow screens wrap plain text only at blank columns between words.
  // Keep diagrams, tall formulas and long unbroken runs as one zoomable image.
  function fit(source, size, available) {
    const w=source.width, h=source.height;
    if (available<=0 || available*size/w>=12) return source;
    const target=Math.floor(available*size/13);
    const data=source.getContext('2d').getImageData(0,0,w,h).data;
    const ink=(x,y)=>data[4*(y*w+x)+1]<180;
    const lines=runs(0,h,y=>{
      for(let x=0;x<w;x++) if(ink(x,y))return true;
      return false;
    },Math.max(2,Math.floor(size*.18)));
    if(!lines.length || lines.some(l=>l.end-l.start>size*2.3))return source;
    const pieces=[], pad=Math.max(2,Math.round(size*.23));
    for(const {start,end} of lines){
      const words=runs(0,w,x=>{
        for(let y=start;y<end;y++) if(ink(x,y))return true;
        return false;
      },Math.max(2,Math.floor(size*.29)));
      if(words.some(word=>word.end-word.start>target-pad*2))return source;
      let left=words[0].start, right=left;
      for(const word of words){
        if(word.end-left>target-pad*2){
          pieces.push({left,right,start,end});
          left=word.start;
        }
        right=word.end;
      }
      pieces.push({left,right,start,end});
    }
    const result=canvas(target,pieces.reduce((sum,l)=>sum+l.end-l.start+2*pad,0));
    const dest=result.getContext('2d');
    dest.fillStyle='white';
    dest.fillRect(0,0,result.width,result.height);
    let y=0;
    for(const piece of pieces){
      const {left,right,start,end}=piece;
      const x0=Math.max(0,left-1),y0=Math.max(0,start-1);
      const width=Math.min(w,right+1)-x0,height=Math.min(h,end+1)-y0;
      dest.drawImage(source,x0,y0,width,height,pad-1,y+pad-1,width,height);
      y+=end-start+2*pad;
    }
    return result;
  }
  root.PracticeV2 = {split,fit};
})(globalThis);
