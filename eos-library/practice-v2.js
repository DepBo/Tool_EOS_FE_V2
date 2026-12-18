// OCR runs locally. The view and grading code only receive text keyed by original letter.
(function (root) {
  'use strict';
  const letters = 'ABCDEF';
  // Each concurrent scan has its own workers. Release their WASM memory
  // when the batch finishes, including cancellation and timeouts.
  function createReader(){
    const workers=new Map();
    let disposed=false;
    return {
      worker(language){
        if(disposed)throw Error('Đã dừng OCR');
        if(!workers.has(language)){
          const pending=root.LocalOptionShuffler.loadTesseract()
            .then(T=>T.createWorker(language))
            .catch(()=>{
              workers.delete(language);
              const error=Error('Không tải được OCR. Kiểm tra kết nối mạng rồi mở lại đề để quét tiếp.');
              error.ocrUnavailable=true;
              throw error;
            });
          workers.set(language,pending);
        }
        return workers.get(language);
      },
      dispose(){
        disposed=true;
        for(const task of workers.values())task.then(worker=>worker.terminate()).catch(()=>{});
        workers.clear();
      }
    };
  }
  function canvas(w,h) {
    const c=document.createElement('canvas');
    c.width=w; c.height=h;
    return c;
  }
  function runs(start,end,test,bridge=0) {
    const result=[];
    for (let i=start;i<end;i++) {
      if (!test(i)) continue;
      const last=result.at(-1);
      if (last && i-last.end<=bridge) last.end=i+1;
      else result.push({start:i,end:i+1});
    }
    return result;
  }
  function longest(groups) {
    return groups.sort((a,b)=>(b.end-b.start)-(a.end-a.start))[0];
  }
  function crop(source,x,y,w,h) {
    const c=canvas(w,h);
    c.getContext('2d').drawImage(source,x,y,w,h,0,0,w,h);
    return c;
  }
  async function readPage(blob) {
    const img=await createImageBitmap(blob);
    const w=img.width,h=img.height;
    if(w*h>16000000){img.close();throw Error('Ảnh quá lớn để đọc trên máy.');}
    const page=canvas(w,h),ctx=page.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);
    ctx.drawImage(img,0,0);img.close();
    // Screenshots can include the dark app frame and the previous answer buttons.
    const pixels=ctx.getImageData(0,0,w,h).data;
    const bright=(x,y)=>pixels[4*(w*y+x)+1]>190;
    if(!bright(0,0)&&!bright(w-1,0)){
      const ys=longest(runs(0,h,y=>{
        let n=0;
        for(let i=1;i<=16;i++)if(bright(Math.floor(w*i/17),y))n++;
        return n>=9;
      },12));
      if(ys&&ys.end-ys.start>h*.32){
        const xs=longest(runs(0,w,x=>{
          let n=0;
          for(let i=1;i<=16;i++)if(bright(x,ys.start+Math.floor((ys.end-ys.start)*i/17)))n++;
          return n>=8;
        },5));
        if(xs&&xs.end-xs.start>w*.5)return crop(page,xs.start,ys.start,xs.end-xs.start,ys.end-ys.start);
      }
    }
    return page;
  }

  // Find the question body, excluding the FU Exam radio column and source footer.
  function prepare(page) {
    const {width:w,height:h}=page;
    const ctx=page.getContext('2d',{willReadFrequently:true});
    const pixels=ctx.getImageData(0,0,w,h).data;
    const ink=(x,y)=>pixels[4*(w*y+x)+1]<158;
    const blue=(x,y)=>{
      const i=4*(w*y+x);
      return pixels[i+2]-pixels[i]>65 && pixels[i]<135;
    };
    const rule=runs(0,Math.floor(h*.45),y=>blue(1,y),1).find(r=>r.end-r.start>=12);
    const quizlet=w===1040 && rule?.start===0 && rule.end===68 && blue(6,10);
    let top=rule?.end||0, left=0, bottom=quizlet?h-49:h;
    const columns=(y0,y1)=>runs(0,Math.floor(w*.22),x=>{
      for(let y=y0;y<y1;y++)if(ink(x,y))return true;
      return false;
    });
    // Require a gutter, not just an estimated margin. Some screenshots have
    // no blue bar, e.g. when copied from inside the dark-mode viewer.
    if(!quizlet && (!rule||rule.end-rule.start<=w*.045)){
      const cols=columns(Math.max(top+2,Math.floor(h*.075)),Math.floor(h*.8));
      const edge=cols.find((c,i)=>i && c.start>w*.095 && c.start-cols[i-1].end>w*.025 && cols[i-1].end<w*.09);
      if(edge){
        left=Math.floor((edge.start+cols[cols.indexOf(edge)-1].end)/2);
        if(!rule)top=Math.floor(h*.06);
      }
    }
    // In the Studyroom Quizlet exporter the pills are separate from the text.
    // Their vertical positions remain reliable even for single-digit options.
    const pills=[];
    if(quizlet){
      const boxes=runs(top,bottom,y=>{
        const i=4*(w*y+52);
        return pixels[i]>=219&&pixels[i]<250&&pixels[i+2]>pixels[i]+3;
      },2).filter(r=>r.end-r.start>=23 && r.end-r.start<=38);
      for(const box of boxes){
        pills.push(box.start);
        ctx.fillStyle='white';ctx.fillRect(43,box.start-3,45,box.end-box.start+6);
      }
    }
    const rows=runs(top,bottom,y=>{
      for(let x=left;x<w;x++)if(ink(x,y))return true;
      return false;
    },1).filter(r=>r.end-r.start>=3);
    if(!rows.length)return null;
    for(let i=1;i<rows.length;i++){
      if(rows[i].start>h*.88 && rows[i].start-rows[i-1].end>Math.max(48,h*.12)){
        bottom=rows[i-1].end+8;break;
      }
    }
    const bodyRows=rows.filter(row=>row.start<bottom);
    const first=bodyRows[0],last=bodyRows.at(-1);
    top=Math.max(top,first.start-14);
    bottom=Math.min(bottom,last.end+15);
    const typical=bodyRows.map(r=>r.end-r.start).sort((a,b)=>a-b)[Math.floor(bodyRows.length/2)];
    const scale=Math.min(2.5,Math.max(1,typical<=23?1.65:1.25),3000/w,5000/(bottom-top));
    const input=canvas(Math.round((w-left)*scale),Math.round((bottom-top)*scale));
    const paint=input.getContext('2d');
    paint.filter='grayscale(100%) contrast(145%)';
    paint.drawImage(page,left,top,w-left,bottom-top,0,0,input.width,input.height);
    return {input,pills:pills.map(y=>(y-top)*scale),quizlet};
  }

  function parse(data,page,options,infer) {
    const lines=data.lines.map(line=>({
      text:line.text.normalize('NFC').replace(/\s+/g,' ').trim(),
      y:(line.bbox.y0+line.bbox.y1)/2
    })).filter(l=>l.text&&!/^(?:multiple choice|choose \d+ answers?|FU ?Exam|Nguồn:.*)$/i.test(l.text));
    const groups=[[]];
    if(page.quizlet){
      if(!page.pills.length)return null;
      for(const y of page.pills)groups.push([]);
      for(const line of lines){
        const index=page.pills.filter(y=>line.y>=y).length;
        groups[index].push(line.text);
      }
    }else{
      // A wrapped answer belongs to the last marker. Never fill in a missing
      // marker by guessing which line starts the next choice.
      for(const {text} of lines){
        if(/^.*\|\s*Multiple Choice\s*Question\s*\d+\s*$/i.test(text)||/^\(Choose \d+ answers?\)$/i.test(text))continue;
        const match=text.match(/^([A-F])[.):：]\s*(.*)$/i) ||
          (groups.length>1 && text.match(/^([B-F])\s+(.+)$/));
        const body=match?match[2]:text;
        if(!match && groups.length>1 && /^\p{Lu}{1,2}[.)]\s/u.test(text))return null;
        if(/\s[A-F][.)]\s+\S/.test(body))return null;
        if(match){
          if(match[1].toUpperCase()!==letters[groups.length-1])return null;
          groups.push([]);
        }
        if(body)groups.at(-1).push(body);
      }
    }
    const [stem,...choices]=groups.map(group=>group.join(' ').trim());
    if(!stem||choices.length<2||choices.length>letters.length||choices.some(x=>!x))return null;
    if(!infer&&choices.length!==options.length)return null;
    return {stem,answers:Object.fromEntries(choices.map((text,i)=>[letters[i],text]))};
  }

  // Repair a joined word only when other options repeat the same phrase,
  // with identical letters and accents and at least two more matching words.
  function restoreSpacing(answers){
    const phrases=Object.values(answers).map(text=>text.split(' '));
    for(const [key,text] of Object.entries(answers)){
      const words=text.split(' ');
      answers[key]=words.map((word,i)=>{
        if(i+2>=words.length||!/^\p{L}{4,}$/u.test(word))return word;
        const matches=phrases.filter(p=>p.length>i+3&&p[i]+p[i+1]===word&&p[i+2]===words[i+1]&&p[i+3]===words[i+2]);
        return matches.length>=2?matches[0][i]+' '+matches[0][i+1]:word;
      }).join(' ');
    }
  }

  async function split(blob,options,subject,infer,reader){
    const page=prepare(await readPage(blob));
    if(!page)return null;
    const language=/^(HCM|MLN|VNR|VIE|PLT)/i.test(subject)?'vie':'eng+vie';

    for(const psm of ['3','6']){
      if(psm==='6'){
        // A smaller raster can make blurry or enlarged labels legible.
        const small=canvas(Math.round(page.input.width*.8),Math.round(page.input.height*.8));
        small.getContext('2d').drawImage(page.input,0,0,small.width,small.height);
        page.input=small;
        page.pills=page.pills.map(y=>y*.8);
      }
      const worker=await reader.worker(psm==='6'?'eng+vie':language);
      const {data}=await worker.recognize(page.input,{tessedit_pageseg_mode:psm});
      const parts=parse(data,page,options,infer);
      if(parts){
        if(language==='vie')restoreSpacing(parts.answers);
        if(new Set(Object.values(parts.answers)).size!==Object.keys(parts.answers).length)return null;
        return parts;
      }
    }
    return null;
  }
  root.PracticeV2={split,createReader};
})(window);
