/* ============================================================
 * 幕星 MX · RuiC-MusicDock 沉浸式 WebGL 氛围背景（MIT 借鉴）
 * 单文件、零依赖：蓝金折射球 + 双玻璃折射透镜 + 动态音频点阵
 * + 冷暖灯光池 + 封面纹理融入球面 + 胶片颗粒。
 * 只在「液态玻璃」+唱片页开启时激活；无 WebGL 时自动退回 CSS 球。
 * ============================================================ */
(function () {
  'use strict';
  const MOBILE = /MXShell|Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || window.innerWidth <= 820;
  // 低配分级：HD630/HD5xx/UHD6xx/核显/软渲染/低线程/手机 → 自动降档，避免核显吃满与手机发热
  const LOW_HINT = MOBILE || (navigator.hardwareConcurrency || 8) <= 4 || window.__MX_PERF_LITE === true;
  let lowGpu = LOW_HINT;
  let gpuName = '';

  // ---- GLSL 片元着色器（源自 MOSS Voice Design / RuiC-MusicDock，MIT）----
  const FRAG = `
precision highp float;
uniform vec2 res; uniform vec3 focus;
uniform float tick, energy, bass, artOpacity;
uniform sampler2D artwork;

float hash(vec2 p){vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);}
float noise(vec2 p){vec2 i=floor(p),b=fract(p);b=b*b*(3.-2.*b);return mix(mix(hash(i),hash(i+vec2(1,0)),b.x),mix(hash(i+vec2(0,1)),hash(i+1.),b.x),b.y);}
float gauss(float x){return exp(-x*x);}
vec3 tint(float a){return mix(vec3(.43,.74,1.),vec3(1.,.72,.39),a);}

vec3 orb(vec2 w,float t,float e,float g,out float alpha){
  float a=atan(w.y,w.x),r=length(w);
  vec2 sd=vec2(cos(a),sin(a));
  float bend=.039*sin(3.*a+t*1.13)+.022*sin(4.*a-t*.96)+.018*cos(2.*a+t*.67)+.010*sin(6.*a+t*.73);
  bend+=e*(.042*sin(5.*a+t*2.57)+.023*cos(7.*a-t*1.65)+.016*sin(10.*a+t*2.18));
  float rr=r/(1.+bend);
  vec2 p=w+.10*vec2(cos(t*.71),sin(t*.97));
  float n=noise(p*2.+vec2(t*.42,-t*.29))*.69+noise(p*4.+vec2(-t*.31,t*.26))*.31;
  float f=mix(length(p),rr,smoothstep(.44,1.,rr))+.15*(n-.5)+.022*sin(p.x*5.+p.y*4.+t*1.3);
  f+=.011*g;
  vec3 gold=mix(vec3(.78,.48,.29),vec3(.91,.68,.50),n);
  vec3 ice=vec3(.62,.77,.98);
  vec3 col=mix(gold,vec3(1.,.924,.685),smoothstep(.015,.49,f+.075*sin(t*.83+3.*p.x)));
  col=mix(col,vec3(.81,.903,.965),smoothstep(.36,.62,f));
  col=mix(col,ice,smoothstep(.53,.685,f));
  col=mix(col,vec3(.16,.19,.338),smoothstep(.62,.866,f));
  col=mix(col,vec3(.25,.158,.15),smoothstep(.79,.906,f));
  col=mix(col,vec3(1.,.749,.466),smoothstep(.867,.977,rr+.023*(n-.5)));
  col=mix(col,vec3(.97,.967,1.),smoothstep(.949,1.003,rr));
  col+=.17*gauss((rr-.969)*41.)*max(0.,sin(3.*a+t));
  col+=.135*gauss((f-.54)*7.)*n;
  col+=.088*gauss((rr-.712)*15.)*(.5+.5*sin(t+2.*a));
  col+=.28*gauss(length((p+vec2(.49,.23))*vec2(1.2,.92))*6.);
  col+=.15*gauss((length(p+vec2(.49,.23))-.129)*51.)*gauss((p.y+.34)*15.);
  col+=.15*gauss((rr-1.022)*74.)*(.5+.5*sin(2.*a-t));
  if(artOpacity>0. && rr<1.02){
    float edge=smoothstep(.38,.98,rr);
    float lens=mix(r,rr,edge);
    vec2 uv=.5+sd*lens*(.49+.093*lens*lens);
    vec2 tangent=vec2(-sd.y,sd.x);
    uv+=edge*(tangent*.014*sin(4.*a+t*.91)+sd*(n-.5)*.032);
    vec3 printColor=texture2D(artwork,uv,edge*edge*4.5).rgb;
    float depth=rr+.06*(n-.5)*edge+.012*sin(4.*a-t)*edge;
    float fade=smoothstep(.59,.923,depth);
    vec3 light=mix(vec3(.54,.76,1.),vec3(1.,.83,.63),.46+.42*cos(a-t*.58));
    vec3 glassColor=printColor*(1.-.23*edge);
    glassColor+=light*gauss((depth-.742)*10.)*(.19+.13*cos(a*2.+t*.59));
    glassColor+=vec3(.81,.91,1.)*.14*gauss((depth-.82)*19.);
    glassColor+=.19*gauss(length((w+vec2(.41,.48))*vec2(.65,1.45))*4.);
    glassColor+=.102*gauss((length(w+vec2(.06,.05))-.74)*37.)*pow(max(0.,cos(a+2.25)),16.);
    col=mix(col,glassColor,artOpacity*(1.-fade));
  }
  col+=g*vec3(.033,.031,.034);
  float mask=1.-smoothstep(.976,1.048,rr);
  float haze=.19*gauss((rr-.99)*6.)+.065*gauss((rr-1.)*2.4);
  alpha=mask+(1.-mask)*haze;
  return mix(vec3(.58,.66,.87),col,mask/max(.0001,alpha));
}

void main(){
  vec2 uv=vec2(gl_FragCoord.x/res.x,1.-gl_FragCoord.y/res.y);
  vec2 plane=vec2(1080.*res.x/res.y,1080.);
  vec2 p=uv*plane;
  float t=tick,e=energy,b=bass;
  vec2 ctr=focus.xy*plane;
  float radius=focus.z*1080.;
  float grain=hash(gl_FragCoord.xy+floor(t*18.)*.674)-.5;

  // 两个缓慢滚动的折射伴随透镜，保留点阵间距
  vec2 warped=p;vec3 glass=vec3(0.);float soft=0.;
  for(int i=0;i<2;i++){
    float h=float(i),dir=1.-2.*h;
    float vtime=t*(.59-.14*h)+h*2.94;
    vec2 center=vec2(110.+(plane.x-220.)*h+dir*(121.*sin(vtime)+45.*sin(t*.988+h)),820.-580.*h+109.*cos(.78*vtime)+35.*sin(t*.97+h));
    float size=min(1.,plane.x/1300.)*(121.-37.*h)*(1.+.17*sin(.71*t+4.*h)+.08*e+.026*b);
    vec2 pos=(p-center)/size;
    if(abs(pos.x)<1.6&&abs(pos.y)<1.6){
      float rad=length(pos),theta=atan(pos.y,pos.x);
      float k=rad*(1.+.048*sin(3.*theta+vtime*1.94)+.033*cos(5.*theta-vtime)+.029*e*sin(6.*theta+t*2.4));
      float mask=1.-smoothstep(.88,1.07,k);
      float front=.55+.45*cos(.94*t+h*2.);
      float fade=(.72+.28*front)*(1.-.61*smoothstep(.958,.99,1.-abs((p.y-955.)/1300.)))*(.57+.43*smoothstep(550.,780.,abs(p.x-960.)));
      vec2 n=pos/max(.001,rad);
      warped-=pos*size*mask*(.30+.14*sin(k*5.+vtime));
      warped+=vec2(n.y,-n.x)*mask*rad*4.2*sin(vtime);
      float rim=gauss((k-.956)*19.),curve=gauss((k-.867)*26.);
      float glint=pow(max(0.,cos(theta+vtime*1.45)),7.);
      float cold=.52+.46*cos(theta-vtime);
      float glow=gauss((k-1.)*5.);
      float val=.056*mask+.05*glow+.08*rim+.32*glint*rim+.09*curve*(1.-cold)+.088*gauss(length((pos+vec2(.37,.52))*vec2(.85,1.))*4.);
      glass+=val*fade*(.8+.2*front)*tint(cold);
      soft+=mask*.28;
    }
  }

  // 动态点阵：密度随音乐能量/低频律动
  float pitch=mix(6.,10.,smoothstep(500.,1900.,plane.x));
  vec2 g=warped/pitch;
  vec2 pt=(floor(g)+.5)*pitch;
  vec2 a=(pt-ctr);float r=length(a);
  vec2 grid=abs(fract(g)-.5);
  vec2 xy=(pt-960.)/360.;
  float d=sin(xy.y*1.7+xy.x*1.1+t*.77+sin(xy.x*1.6-t*.51)*1.43);
  float drift=.36+.26*d+.22*cos(1.8*xy.x-t*.71+xy.y+sin(t*.29+xy.y*1.7))+.19*cos(3.1*xy.y+xy.x*1.4+t*.62);
  float pulse=gauss((r-radius-25.-75.*e)/90.);
  float echo=.5+.5*cos(.030*r-t*4.3+1.3*sin(.012*a.y+t));
  float density=clamp(drift+(.18+.33*e)*echo+.22*pulse,0.,1.);
  float size=.038+.382*pow(density,1.5);
  vec2 ds=max(grid-size*.48,vec2(0.));
  float dotmask=1.-smoothstep(size*.52-.045,size*.52+.045,length(ds));
  float edge=clamp(pow(2.*length((uv-.5)*vec2(1.1,1.1)),1.8),0.,1.);
  vec3 col=vec3(.016,.018,.023)+.018*drift;
  vec3 dt=mix(vec3(.73,.74,.78),tint(.5+.5*sin(t*.5+xy.x)),.34+.27*echo);
  col+=dt*.83*dotmask*(.048+.127*density+.045*e*echo)*(.32+.68*edge)*density;
  col+=vec3(.23,.34,.5)*.064*gauss((p.x-1400.-360.*sin(t*.4))/540.)*gauss((p.y-800.)/310.);
  col+=vec3(.7,.47,.3)*.045*gauss((p.x-260.-230.*sin(t*.37))/500.)*gauss(p.y/240.);
  col=col*(1.+soft)+glass;

  vec2 rel=(uv-focus.xy)*res/res.y;
  if(focus.z>0. && length(rel)<2.1*focus.z){
    float alpha;
    vec3 color=orb(rel/focus.z,t,e,grain,alpha);
    col=mix(col,color,alpha);
  }
  // 控件/搜索面折射的更宽光池
  float a1=gauss(length((uv-vec2(.26+.08*sin(t*.32),1.14))*vec2(3.7,6.)));
  float a2=gauss(length((uv-vec2(.74+.13*cos(t*.42),1.14))*vec2(4.8,5.8)));
  col+=vec3(.94,.57,.33)*a1*.48+vec3(.43,.71,1.)*a2*.56;
  if(focus.z==0.){
    float y=uv.y-.45+.17*sin(4.5*uv.x+t*.24);
    float glow=gauss(y*4.)+.64*gauss((y-.12)*10.);
    col+=tint(uv.x)*glow*(.095+.075*drift);
  }
  gl_FragColor=vec4(col+.013*grain+.010*(hash(floor(gl_FragCoord.xy*.55))-.5),1.);
}`;

  const VS = 'attribute vec2 p; void main(){gl_Position=vec4(p,0.,1.);}';

  // 低配简化着色器：透镜 2→1、噪声 2→1、去高频高光与颗粒、点阵更疏，片元成本约减半
  const FRAG_LOW = FRAG
    .replace('for(int i=0;i<2;i++){', 'for(int i=0;i<1;i++){')
    .replace('float n=noise(p*2.+vec2(t*.42,-t*.29))*.69+noise(p*4.+vec2(-t*.31,t*.26))*.31;', 'float n=noise(p*2.+vec2(t*.42,-t*.29));')
    .replace(/  col\+=.088\*gauss\(\(rr-\.712\)[^\r\n]*[\r\n]/, '')
    .replace(/  col\+=.15\*gauss\(\(length\(p\+vec2\(\.49,\.23\)\)[^\r\n]*[\r\n]/, '')
    .replace('float grain=hash(gl_FragCoord.xy+floor(t*18.)*.674)-.5;', 'float grain=0.;')
    .replace('float pitch=mix(6.,10.,smoothstep(500.,1900.,plane.x));', 'float pitch=mix(9.,14.,smoothstep(500.,1900.,plane.x));')
    .replace(/gl_FragColor=vec4\(col\+\.013\*grain[^\r\n]*\);/, 'gl_FragColor=vec4(col+.006*grain,1.);');

  const state = {
    canvas: null, gl: null, program: null, texture: null, quad: null,
    loc: {}, audio: null, orbEl: null,
    ctx: null, analyser: null, bins: null,
    raf: 0, timer: 0, start: 0, lastFrame: 0, t: 1.1, e: 0, low: 0,
    artStart: null, geometry: null, active: false, downgraded: false,
    slowStreak: 0, prevFrame: 0, cssOn: false, uploadCover: null
  };

  function buildProgram() {
    const gl = state.gl;
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS));
    try { gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, lowGpu ? FRAG_LOW : FRAG)); }
    catch (e) { if (!lowGpu) throw e; gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG)); }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    if (state.program) gl.deleteProgram(state.program);
    state.program = prog;
    state.loc = {};
    ['res','focus','tick','energy','bass','artOpacity','artwork'].forEach(n => state.loc[n] = gl.getUniformLocation(prog, n));
    if (!state.quad) state.quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, state.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,3,-1,-1,3]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(pos); gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
    if (state.texture) {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, state.texture);
      gl.uniform1i(state.loc.artwork, 0);
    }
    state.geometry = null;
  }

  function compile(gl, type, code) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, code); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  }

  function init() {
    const canvas = document.getElementById('mxAmbient');
    const orb = document.getElementById('discRound') || document.getElementById('discVinyl');
    const audio = document.getElementById('musicAudio'); // 精确到音乐播放器，避免抓到直播 audio
    if (!canvas || !orb) return false;
    state.canvas = canvas; state.orbEl = orb; state.audio = audio;
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: false });
    if (!gl) return false;
    state.gl = gl;
    // 读真实 GPU 型号：HD630/HD5xx/UHD6xx/软渲染直接进低配档
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        gpuName = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
        if (/HD\s*(Graphics)?\s*[3456]\d{2}|UHD\s*6\d{2}|Iris|SwiftShader|Basic Render|llvmpipe|Mali|Adreno|PowerVR/i.test(gpuName)) lowGpu = true;
      }
    } catch {}
    if (window.__MX_PERF_LITE) lowGpu = true;
    const tex = gl.createTexture(); state.texture = tex;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0,0,0,0]));
    buildProgram();

    // 封面纹理：每首歌栅格化一次
    state.uploadCover = image => {
      state.artStart = null; schedule();
      if (!image) { gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null); return false; }
      try {
        const size = Math.min(image.naturalWidth || 512, image.naturalHeight || 512);
        const cap = lowGpu ? 512 : 1024;
        const surface = document.createElement('canvas');
        surface.width = surface.height = Math.min(cap, 2 ** Math.ceil(Math.log2(size)));
        const pen = surface.getContext('2d');
        pen.drawImage(image, (image.naturalWidth-size)/2, (image.naturalHeight-size)/2, size, size, 0, 0, surface.width, surface.height);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,surface);
        if (!lowGpu) {
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        }
        state.artStart = performance.now();
        return true;
      } catch { return false; }
    };

    // 频谱能量驱动球体与点阵。
    // 优先复用幕星主程序已有的 visualAnalyser（captureStream 影子流，跨域音频不会静音）；
    // 由 MXAmbient.setAnalyser() 注入。绝不在这里 createMediaElementSource，否则跨域音频会被静音。
    state.bins = new Uint8Array(512);

    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    state.motion = motion;
    motion.addEventListener('change', schedule);
    const ro = new ResizeObserver(() => { state.geometry = null; schedule(); });
    ro.observe(orb); ro.observe(canvas);
    window.addEventListener('resize', () => { state.geometry = null; schedule(); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        cancelAnimationFrame(state.raf); state.raf = 0;
        clearTimeout(state.timer); state.timer = 0;
        state.prevFrame = 0;
      } else { state.geometry = null; schedule(); }
    });
    canvas.addEventListener('webglcontextlost', () => stop());
    return true;
  }

  // 画布尺寸与分辨率：orb / ambient 两模式共用，保证启动即铺满全屏渲染气泡与点阵
  function resizeCanvas() {
    const gl = state.gl, canvas = state.canvas;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!h || !w) return null;
    // 低配/手机降分辨率控发热；高配保留原上限不降画质
    const maxPixels = lowGpu ? (MOBILE ? 550000 : 1000000) : (MOBILE ? 900000 : 2500000);
    const maxDpr = lowGpu ? (MOBILE ? 0.85 : 1.0) : (MOBILE ? 1.0 : 1.65);
    const scale = Math.min(devicePixelRatio || 1, maxDpr, Math.sqrt(maxPixels/(w*h)));
    const width = Math.round(w*scale), height = Math.round(h*scale);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width; canvas.height = height; gl.viewport(0,0,width,height);
    }
    gl.uniform2f(state.loc.res, width, height);
    return { w, h };
  }
  function measure() {
    const dim = resizeCanvas(); if (!dim) return null;
    const rect = state.orbEl.getBoundingClientRect();
    // 球心/半径映射到 shader 平面（对齐 RuiC：uv.y 在 shader 内已翻转，这里不再翻）
    const cx = (rect.left + rect.width/2) / dim.w;
    const cy = (rect.top + rect.height/2) / dim.h;
    const radius = rect.width / dim.h; // focus.z 再乘 .482 得到实际球半径，勿在此除以 2
    return { x: cx, y: cy, radius };
  }

  function schedule(delay) {
    if (!state.active || document.hidden) return; // 未激活/后台不渲染
    if (state.raf || state.timer) return;
    if (delay > 0) {
      state.timer = setTimeout(() => { state.timer = 0; schedule(); }, delay);
      return;
    }
    state.raf = requestAnimationFrame(frame);
  }

  function frame(now) {
    state.raf = 0; state.frames = (state.frames || 0) + 1;
    const gl = state.gl, audio = state.audio, motion = state.motion;
    if (!state.active || document.hidden || gl.isContextLost()) return;
    // 高配全速跟随刷新率；低配/手机按设备限帧，无音频播放时进一步降到约 12fps 省电
    const playing = !!(audio && !audio.paused);
    const minGap = lowGpu ? (MOBILE ? (playing ? 50 : 83) : (playing ? 33 : 83)) : (MOBILE ? 42 : 0);
    if (minGap) {
      const gap = state.lastFrame ? now - state.lastFrame : minGap;
      // 留 2ms 容差，避免 setTimeout→rAF 相位误差让帧一直卡在边界不绘制
      if (gap < minGap - 2) { schedule(Math.max(8, minGap - gap + 4)); return; }
    } else if (!state.downgraded && state.lastFrame) {
      // 自适应保护：高配机若连续 15 帧低于 30fps（HD630 等核显），自动切简化着色器
      const gap = now - state.lastFrame;
      if (gap > 0 && gap < 400) {
        state.slowStreak = gap > 34 ? state.slowStreak + 1 : Math.max(0, state.slowStreak - 1);
        if (state.slowStreak >= 15) {
          state.downgraded = true; lowGpu = true;
          try { buildProgram(); } catch {}
        }
      }
    }
    state.lastFrame = now;
    const dt = now - state.start;
    if (!motion.matches || state.e > .01) schedule();
    state.start = now;
    resizeCanvas(); state.resizes = (state.resizes || 0) + 1; // 启动即铺满全屏，气泡/点阵/光斑才不会因默认 300×150 而看不见
    // 时间与音频律动推进：orb 与 ambient 共用，保证回到搜索页后点阵/光斑/气泡照常流动（先生 20:36 BUG）
    if (!motion.matches) {
      state.t += Math.min(dt,100) * (audio && !audio.paused ? .00092 : .00032);
      let level = 0, kick = 0;
      if (state.analyser && audio && !audio.paused) {
        if (state.bins.length !== state.analyser.frequencyBinCount) state.bins = new Uint8Array(state.analyser.frequencyBinCount);
        state.analyser.getByteFrequencyData(state.bins);
        const n = Math.min(65, state.bins.length);
        for (let i=1;i<n;i++) level += state.bins[i]/(n*180);
        kick = (state.bins[1]+state.bins[2]+state.bins[3])/765;
      }
      const step = Math.min(dt,100)*.03;
      state.e += (Math.min(level,1)-state.e)*(1-.70**step);
      state.low += (kick-state.low)*(1-.67**step);
    }
    // 氛围模式（全站点阵+透镜光斑，不画球）：focus.z=0 走 shader 的横向光带分支
    if (state.mode === 'ambient') {
      gl.uniform3f(state.loc.focus, 0.5, 0.5, 0);
      gl.uniform1f(state.loc.artOpacity, 0);
      gl.uniform1f(state.loc.tick, state.t);
      gl.uniform1f(state.loc.energy, state.e);
      gl.uniform1f(state.loc.bass, state.low);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!state.cssOn) { document.documentElement.classList.add('mx-webgl'); state.cssOn = true; }
      return;
    }
    state.geometry ||= measure();
    const geo = state.geometry; if (!geo) return;
    gl.uniform3f(state.loc.focus, geo.x, geo.y, geo.radius*(.482+.031*state.low));
    const mix = state.artStart === null ? 0 : motion.matches ? 1 : Math.min(1,Math.max(0,(now-state.artStart)/480));
    gl.uniform1f(state.loc.artOpacity, mix*mix*(3-2*mix));
    gl.uniform1f(state.loc.tick, state.t);
    gl.uniform1f(state.loc.energy, state.e);
    gl.uniform1f(state.loc.bass, state.low);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!state.cssOn) { document.documentElement.classList.add('mx-webgl'); state.cssOn = true; }
  }

  function start(mode, full) {
    if (!state.gl && !init()) return;
    state.active = true;
    state.mode = mode || 'orb';
    // 唱片页画球(orb)或唱片页气泡开启(full)时隐藏底层页面；纯首页氛围只铺光景不隐藏 UI
    document.documentElement.classList.toggle('mx-webgl-on', !!(full || state.mode === 'orb'));
    state.geometry = null; state.start = performance.now();
    schedule();
  }
  function stop() {
    state.active = false;
    cancelAnimationFrame(state.raf); state.raf = 0;
    clearTimeout(state.timer); state.timer = 0;
    state.lastFrame = 0; state.prevFrame = 0;
    const cv = state.canvas; if (cv) { cv.width = cv.height = 1; }
    state.cssOn = false;
    document.documentElement.classList.remove('mx-webgl', 'mx-webgl-on');
  }

  // 对外 API：幕星在打开/关闭唱片页、切封面、换歌时调用
  window.MXAmbient = {
    init, start, stop,
    setAnalyser(a) { state.analyser = a || null; }, // 复用主程序的 visualAnalyser
    setCover(img) { if (state.uploadCover) state.uploadCover(img); },
    refresh() { state.geometry = null; if (!state.raf && state.active) schedule(); },
    isActive() { return state.active; },
    quality() { return { low: lowGpu, mobile: MOBILE, downgraded: state.downgraded, gpu: gpuName,
      active: state.active, frames: state.frames || 0, resizes: state.resizes || 0 }; }
  };
})();
