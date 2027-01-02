/* LOMBELLO TECH: the mark as a real-time 3D model. Plain WebGL2, no libraries. */
(() => {
  'use strict';
  const root = document.documentElement;
  const canvas = document.getElementById('scene');
  if (!canvas) return;

  const fail = () => root.classList.add('no-scene');
  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false,
    powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true,
  });
  const floats = () => gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
  if (!gl || !floats()) return fail();
  const card = gl.getExtension('WEBGL_debug_renderer_info');
  if (/swiftshader|llvmpipe|softpipe|basic render/i.test(gl.getParameter(card ? card.UNMASKED_RENDERER_WEBGL : gl.RENDERER))) return fail(); // drawn by the CPU

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const coarse = matchMedia('(pointer: coarse)').matches;

  /* ---------- small maths ---------- */
  let seed = 7;
  const rnd = () => { // mulberry32: the same wall on every visit
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const mul = (a, b) => {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  };
  const look = (eye, at, up) => {
    const z = norm([eye[0] - at[0], eye[1] - at[1], eye[2] - at[2]]);
    const x = norm(cross(up, z)), y = cross(z, x);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
  };
  const lin = (hex) => [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });

  /* ---------- shapes: volumes cut into a fixed number of blocks ---------- */
  const LIGHT = 460, OCHRE = 150, N = LIGHT + OCHRE;
  const box = (x0, x1, y0, y1, d, rz = 0) => ({ c: [(x0 + x1) / 2, (y0 + y1) / 2, 0], h: [(x1 - x0) / 2, (y1 - y0) / 2, d / 2], rz });
  const bar = (x, y, len, thick, d, rz) => ({ c: [x, y, 0], h: [len / 2, thick / 2, d / 2], rz });

  // Always split the heaviest block, so every shape ends with exactly `count` of them.
  const fill = (volumes, count) => {
    const list = volumes.map((v) => ({ o: v, c: [0, 0, 0], h: v.h.slice(), w: 1 }));
    const weight = (b) => b.h[0] * b.h[1] * b.h[2] * b.w;
    while (list.length < count) {
      let k = 0, best = -1;
      for (let i = 0; i < list.length; i++) { const w = weight(list[i]); if (w > best) { best = w; k = i; } }
      const b = list[k];
      const s = [b.h[0], b.h[1] * 1.35, b.h[2] * 0.8]; // prefer blocks wider than tall
      const a = s[0] >= s[1] && s[0] >= s[2] ? 0 : s[1] >= s[2] ? 1 : 2;
      const r = [0.5, 0.38, 0.62, 0.34, 0.66][(rnd() * 5) | 0];
      const p = { o: b.o, c: b.c.slice(), h: b.h.slice(), w: 0.25 + rnd() ** 2 * 3 };
      const q = { o: b.o, c: b.c.slice(), h: b.h.slice(), w: 0.25 + rnd() ** 2 * 3 };
      p.h[a] = b.h[a] * r; q.h[a] = b.h[a] * (1 - r);
      p.c[a] = b.c[a] - b.h[a] + p.h[a]; q.c[a] = b.c[a] + b.h[a] - q.h[a];
      list[k] = p; list.push(q);
    }
    return list.map(({ o, c, h }) => {
      const s = Math.sin(o.rz), k = Math.cos(o.rz);
      return { p: [o.c[0] + c[0] * k - c[1] * s, o.c[1] + c[0] * s + c[1] * k, o.c[2] + c[2]], h: h.map((x) => Math.max(0.05, x - 0.05)), r: [0, 0, o.rz] };
    });
  };
  // Neighbours stay neighbours between shapes: order by columns, then by height.
  const order = (list) => {
    const cols = Math.round(Math.sqrt(list.length / 3)), per = Math.ceil(list.length / cols);
    list.sort((a, b) => a.p[0] - b.p[0]);
    const out = [];
    for (let i = 0; i < list.length; i += per) out.push(...list.slice(i, i + per).sort((a, b) => a.p[1] - b.p[1] || a.p[2] - b.p[2]));
    return out;
  };
  const shape = (light, ochre, extra = {}) => ({ b: [...order(fill(light, LIGHT)), ...order(fill(ochre, OCHRE))], zoom: 1, mid: [0, 25, 0], ...extra });

  const viaduct = () => {
    const out = [], span = 25, pier = 5, top = 33, step = 1.25;
    for (let a = -1; a <= 1; a++)
      for (let x = -span / 2; x < span / 2 - 0.01; x += step) {
        const m = (x + step / 2) / (span / 2), y = 9 + 19 * Math.sqrt(1 - m * m);
        out.push(box(a * (span + pier) + x, a * (span + pier) + x + step, y, top, 13));
      }
    for (const p of [-1.5, -0.5, 0.5, 1.5]) out.push(box(p * (span + pier) - pier / 2, p * (span + pier) + pier / 2, 0, top, 15));
    return out;
  };

  const mark = shape([box(-22, -6, 28, 52, 13), box(-22, 8, 14, 28, 13)], [box(-22, 22, 0, 14, 17)]);
  const shapes = {
    mark,
    software: shape([bar(-15, 30.6, 33, 9, 14, -Math.PI / 4.6), bar(-15, 11.4, 33, 9, 14, Math.PI / 4.6)], [box(6, 34, 0, 8, 14)], { zoom: 0.98, mid: [1, 21, 0] }),
    infrastructure: shape(viaduct(), [box(-50, 50, 33, 38, 20)], { zoom: 0.64, mid: [0, 20, 0] }),
    open: { ...mark, zoom: 0.74, mid: [0, 34, 0], b: mark.b.map(({ p, h, r }) => ({ p: [p[0] * 1.62, 5 + p[1] * 1.3, p[2] * 2.1], h, r })) },
    go: shape([bar(8.7, 15, 32, 9, 14, Math.PI / 4), bar(-8.7, 15, 32, 9, 14, -Math.PI / 4)], [box(-4.3, 4.3, 11, 60, 12)], { zoom: 0.8, mid: [0, 29, 0] }),
  };

  /* ---------- blocks: springs for position, size and turn ---------- */
  const F = 9; // px py pz  hx hy hz  rx ry rz
  const cur = new Float32Array(N * F), vel = new Float32Array(N * F), goal = new Float32Array(N * F);
  const due = new Float32Array(N), next = new Float32Array(N * F), stiff = new Float32Array(N);
  const inst = new Float32Array(N * 12), relief = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    stiff[i] = 95 + rnd() * 60;
    relief[i] = (rnd() - 0.5) * 0.36 + (rnd() < 0.09 ? 1.1 : 0);
    inst[i * 12 + 9] = i < LIGHT ? 0 : 1;
    inst[i * 12 + 10] = rnd();
    inst[i * 12 + 11] = rnd();
  }
  let state = 'mark', clock = 0, moving = true, kick = false, tour = [];
  const cam = { zoom: 1, mx: 0, my: 25, vz: 0, vx: 0, vy: 0 };
  const put = (arr, i, b) => {
    const k = i * F;
    arr[k] = b.p[0]; arr[k + 1] = b.p[1]; arr[k + 2] = b.p[2] + relief[i];
    arr[k + 3] = b.h[0]; arr[k + 4] = b.h[1]; arr[k + 5] = b.h[2];
    arr[k + 6] = b.r[0]; arr[k + 7] = b.r[1]; arr[k + 8] = b.r[2];
  };
  const snap = () => {
    for (let i = 0; i < N; i++) { put(goal, i, shapes[state].b[i]); due[i] = Infinity; }
    cur.set(goal); vel.fill(0);
    const s = shapes[state]; cam.zoom = s.zoom; cam.mx = s.mid[0]; cam.my = s.mid[1]; cam.vz = cam.vx = cam.vy = 0;
    moving = false; wake();
  };
  const to = (name, from) => {
    if (!shapes[name] || name === state) return;
    state = name; kick = true;
    root.dataset.shape = name;
    if (calm.matches) return snap();
    const o = from || [-10, 0];
    for (let i = 0; i < N; i++) {
      put(next, i, shapes[name].b[i]);
      due[i] = clock + Math.hypot(cur[i * F] - o[0], cur[i * F + 1] - o[1]) * 0.0065 + rnd() * 0.09;
    }
    moving = true; wake();
  };
  // First visit: one shape per line of the headline, then the mark. Under five seconds.
  const enter = (whole) => {
    const said = [...document.querySelectorAll('.line')].map((l) => l.dataset.to), cues = [1.1, 2.15, 3.1];
    tour = [...said, 'mark'].map((name, i) => [cues[i - 1] || 0, name]);
    if (!whole) tour = tour.slice(-1);
    state = tour.shift()[1];
    root.dataset.shape = state;
    const s = shapes[state];
    cam.zoom = s.zoom; cam.mx = s.mid[0]; cam.my = s.mid[1];
    for (let i = 0; i < N; i++) {
      const b = s.b[i], k = i * F;
      put(next, i, b);
      cur[k] = b.p[0] * 1.7 + (rnd() - 0.5) * 30; cur[k + 1] = b.p[1] * 1.2 + 14 + rnd() * 26; cur[k + 2] = b.p[2] + (rnd() - 0.4) * 70;
      for (const j of [6, 7, 8]) cur[k + j] = (rnd() - 0.5) * 4;
      goal.set(cur.subarray(k, k + F), k);
      due[i] = 0.02 + b.p[1] * 0.006 + (b.p[0] + 34) * 0.003 + rnd() * 0.12;
    }
  };

  const poke = { x: 0, y: 0, on: 0, want: 0 };
  const DT = 1 / 120;
  const step = () => {
    clock += DT;
    let busy = tour.length;
    if (tour.length && clock >= tour[0][0]) to(tour.shift()[1]);
    poke.on += (poke.want - poke.on) * 0.06;
    if (Math.abs(poke.want - poke.on) > 0.004) busy = 1;
    for (let i = 0; i < N; i++) {
      const k = i * F;
      if (due[i] <= clock) {
        due[i] = Infinity;
        for (let j = 0; j < F; j++) goal[k + j] = next[k + j];
        if (kick) { // lift off before travelling
          vel[k + 2] += (rnd() - 0.3) * 110; vel[k + 1] += rnd() * 34;
          vel[k + 6] += (rnd() - 0.5) * 9; vel[k + 7] += (rnd() - 0.5) * 9;
        }
      } else if (due[i] !== Infinity) busy = 1;
      let lift = 0;
      if (poke.on > 0.004) {
        const dx = cur[k] - poke.x, dy = cur[k + 1] - poke.y, q = (dx * dx + dy * dy) / 70;
        if (q < 6) lift = Math.exp(-q) * poke.on * (5 + inst[i * 12 + 10] * 6);
      }
      const s = stiff[i], c = 2 * Math.sqrt(s) * 0.8;
      for (let j = 0; j < F; j++) {
        const g = goal[k + j] + (j === 2 ? lift : 0), e = g - cur[k + j];
        vel[k + j] += (e * s - vel[k + j] * c) * DT;
        cur[k + j] += vel[k + j] * DT;
        if (Math.abs(e) > 0.012 || Math.abs(vel[k + j]) > 0.03) busy = 1;
      }
    }
    const t = shapes[state];
    for (const [a, v, g] of [['zoom', 'vz', t.zoom], ['mx', 'vx', t.mid[0]], ['my', 'vy', t.mid[1]]]) {
      cam[v] += ((g - cam[a]) * 26 - cam[v] * 10) * DT; cam[a] += cam[v] * DT;
      if (Math.abs(g - cam[a]) > 0.0015 * Math.max(1, Math.abs(g))) busy = 1;
    }
    moving = !!busy;
  };

  /* ---------- shaders ---------- */
  const V = '#version 300 es\nprecision highp float;precision highp int;\n';
  const PLACE = `
layout(location=0) in vec3 aS;layout(location=1) in vec3 aN;
layout(location=2) in vec3 iP;layout(location=3) in vec3 iH;layout(location=4) in vec3 iR;layout(location=5) in vec3 iC;
mat3 rot(vec3 r){vec3 s=sin(r),c=cos(r);
 return mat3(c.z,s.z,0,-s.z,c.z,0,0,0,1)*mat3(c.y,0,-s.y,0,1,0,s.y,0,c.y)*mat3(1,0,0,0,c.x,s.x,0,-s.x,c.x);}
vec3 place(out mat3 R){R=rot(iR);vec3 h=max(iH,0.);float b=min(.16,min(h.x,min(h.y,h.z))*.5);
 return iP+R*(aS*(h-b*(1.-abs(aN))));}`;
  const depthVS = V + PLACE + 'uniform mat4 uL;void main(){mat3 R;gl_Position=uL*vec4(place(R),1);}';
  const depthFS = V + 'void main(){}';
  const sceneVS = V + PLACE + `
uniform mat4 uVP;uniform bool uFloor;out vec3 vP,vN;flat out vec3 vC;
void main(){if(uFloor){vP=vec3(aS.x*900.,0,aS.z*900.);vN=vec3(0,1,0);vC=vec3(0);gl_Position=uVP*vec4(vP,1);return;}
 mat3 R;vP=place(R);vN=R*aN;vC=iC;gl_Position=uVP*vec4(vP,1);}`;
  const sceneFS = V + `precision highp sampler2DShadow;
in vec3 vP,vN;flat in vec3 vC;out vec4 o;
uniform bool uFloor,uFine;uniform sampler2DShadow uSunMap,uSkyMap;uniform mat4 uSunM,uSkyM;
uniform vec3 uSun,uSky,uEye,uSunC,uSkyC,uBg,uWall,uOchre;uniform float uNight,uBounce;uniform vec4 uG[12];
float tap(sampler2DShadow m,vec4 q,vec2 d){return texture(m,vec3(q.xy+d,q.z));}
float vis(sampler2DShadow m,mat4 M,vec3 n,vec3 l,float r){
 float g=clamp(dot(n,l),0.,1.);vec4 q=M*vec4(vP+n*(.1+.28*(1.-g)),1);q.xyz=q.xyz*.5+.5;q.z=min(q.z,1.)-.0004;
 if(r<=0.)return tap(m,q,vec2(0));
 float s=0.;for(int i=0;i<16;i++){float a=float(i)*2.39996,d=sqrt((float(i)+.5)/16.)*r;s+=tap(m,q,d*vec2(cos(a),sin(a)));}
 return s/16.;}
void main(){
 vec3 n=normalize(vN),v=normalize(uEye-vP);
 float nl=max(dot(n,uSun),0.),sun=nl*vis(uSunMap,uSunM,n,uSun,uFine?0.:.0011),sky;
 float up=n.y*.5+.5,low=clamp(vP.y/16.,0.,1.);
 if(uFine)sky=2.*max(dot(n,uSky),0.)*vis(uSkyMap,uSkyM,n,uSky,.006);
 else sky=mix(.32,1.,up*up)*mix(.42,1.,vis(uSkyMap,uSkyM,n,uSky,.03));
 vec3 glow=vec3(0);
 for(int i=0;i<12;i++){vec3 d=uG[i].xyz-vP;float q=dot(d,d);glow+=uG[i].w*max(dot(n,d)/sqrt(q)+.1,0.)/(q+30.+q*q*.0012);}
 glow*=uOchre*uBounce;
 if(uFloor){vec3 full=uSunC*nl+uSkyC;
  vec3 f=(uSunC*sun+uSkyC*sky)/full;float r=length(vP.xz)/150.;
  o=vec4(uBg*mix(f,vec3(1),smoothstep(.55,1.,r))+glow*mix(.16,.34,uNight)*(1.-smoothstep(.4,1.,r)),1);return;}
 float och=vC.x;
 vec3 alb=mix(uWall*(.9+.14*vC.y),uOchre*(.9+.16*vC.y),och);
 vec3 hv=normalize(uSun+v);float fr=pow(1.-max(dot(n,v),0.),5.);
 float sp=pow(max(dot(n,hv),0.),70.)*.55*(sun>0.?sun/max(nl,.05):0.);
 vec3 ground=uBg*(1.-up)*mix(.12,.34,low)*(1.-.4*uNight);
 vec3 c=alb*(uSunC*sun+uSkyC*sky+ground+glow)+uSunC*sp*.5+uSkyC*fr*.25*sky;
 c=mix(c,c*.35+uOchre*vec3(1.,.9,.7)*(.72+.75*vC.z*vC.z)*(.8+.2*max(dot(n,v),0.)),och*uNight);
 o=vec4(c,1);}`;
  const quadVS = V + 'out vec2 u;void main(){u=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(u*2.-1.,0,1);}';
  const copyFS = V + 'in vec2 u;out vec4 o;uniform sampler2D uT;void main(){o=texture(uT,u);}';
  const downFS = V + `in vec2 u;out vec4 o;uniform sampler2D uT;uniform vec2 uPx;uniform bool uCut;
void main(){vec3 c=vec3(0);for(int i=0;i<4;i++){vec2 d=vec2(i&1,i>>1)*2.-1.;vec3 t=texture(uT,u+d*uPx).rgb;c+=uCut?t*smoothstep(.75,1.3,max(t.r,max(t.g,t.b))):t;}o=vec4(c*.25,1);}`;
  const upFS = V + `in vec2 u;out vec4 o;uniform sampler2D uT;uniform vec2 uPx;
void main(){vec3 c=texture(uT,u).rgb*4.;for(int i=0;i<4;i++){vec2 d=vec2(i&1,i>>1)*2.-1.;c+=texture(uT,u+d*uPx).rgb*2.;}
c+=texture(uT,u+vec2(uPx.x*2.,0)).rgb+texture(uT,u-vec2(uPx.x*2.,0)).rgb+texture(uT,u+vec2(0,uPx.y*2.)).rgb+texture(uT,u-vec2(0,uPx.y*2.)).rgb;o=vec4(c/16.,1);}`;
  // Values up to the paper colour pass untouched, so the floor matches the page exactly.
  const showFS = V + `in vec2 u;out vec4 o;uniform sampler2D uA,uGlow;uniform float uBloom;
void main(){vec3 c=texture(uA,u).rgb+texture(uGlow,u).rgb*uBloom;
 float m=max(c.r,max(c.g,c.b)),k=.925;if(m>k){float t=k+(1.-k)*(1.-exp(-(m-k)/(1.-k)*.35));c=mix(c*t/m,vec3(t),clamp((m-1.)*.16,0.,.6));}
 c=mix(12.92*c,1.055*pow(max(c,1e-5),vec3(1./2.4))-.055,step(.0031308,c));
 float n=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));o=vec4(c+(n-.5)*.7/255.,1);}`;

  let P, tex, fbo, rb, bloom, size = [0, 0], short = false, scale = 1, vao, ibuf, empty;
  const SH = coarse ? 1024 : 2048;
  const program = (vs, fs) => {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h);
      if (!gl.getShaderParameter(h, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(h));
      gl.attachShader(p, h);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const n = gl.getActiveUniform(p, i).name; u[n.replace('[0]', '')] = gl.getUniformLocation(p, n);
    }
    return { p, u };
  };
  const texture = (w, h, i, f, t, filter) => {
    const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x);
    gl.texImage2D(gl.TEXTURE_2D, 0, i, w, h, 0, f, t, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return x;
  };
  const target = (t, at = gl.COLOR_ATTACHMENT0) => {
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, at, gl.TEXTURE_2D, t, 0); return f;
  };
  const colour = (w, h) => { const t = texture(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR); return { t, f: target(t), w, h }; };

  const build = () => {
    P = {
      depth: program(depthVS, depthFS), scene: program(sceneVS, sceneFS), copy: program(quadVS, copyFS),
      down: program(quadVS, downFS), up: program(quadVS, upFS), show: program(quadVS, showFS),
    };
    // Bevelled block: 24 vertices, one per corner and face; normals blend across the bevels.
    const v = [], id = {}, ix = [];
    for (let c = 0; c < 8; c++) for (let a = 0; a < 3; a++) {
      const s = [c & 1 ? 1 : -1, c & 2 ? 1 : -1, c & 4 ? 1 : -1], n = [0, 0, 0]; n[a] = s[a];
      id[s + '|' + a] = v.length / 6; v.push(...s, ...n);
    }
    const tri = (a, b, c) => {
      const p = [a, b, c].map((i) => { const s = v.slice(i * 6, i * 6 + 3), n = v.slice(i * 6 + 3, i * 6 + 6); return s.map((x, j) => x * (n[j] ? 1 : 0.8)); });
      const e = p[1].map((x, i) => x - p[0][i]), f = p[2].map((x, i) => x - p[0][i]);
      ix.push(...(dot(cross(e, f), p[0]) > 0 ? [a, b, c] : [a, c, b]));
    };
    const quad = (a, b, c, d) => { tri(a, b, c); tri(b, d, c); };
    const at = (a, sa, b, sb, sc, face) => { const s = [0, 0, 0]; s[a] = sa; s[b] = sb; s[3 - a - b] = sc; return id[s + '|' + face]; };
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3;
      for (const s of [-1, 1]) {
        quad(at(a, s, b, -1, -1, a), at(a, s, b, 1, -1, a), at(a, s, b, -1, 1, a), at(a, s, b, 1, 1, a));
        for (const t of [-1, 1]) quad(at(a, s, b, t, -1, a), at(a, s, b, t, 1, a), at(a, s, b, t, -1, b), at(a, s, b, t, 1, b));
      }
    }
    for (let c = 0; c < 8; c++) { const s = [c & 1 ? 1 : -1, c & 2 ? 1 : -1, c & 4 ? 1 : -1]; tri(id[s + '|0'], id[s + '|1'], id[s + '|2']); }
    empty = gl.createVertexArray(); vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, i * 12); }
    ibuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ibuf); gl.bufferData(gl.ARRAY_BUFFER, inst.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(i + 2); gl.vertexAttribPointer(i + 2, 3, gl.FLOAT, false, 48, i * 12); gl.vertexAttribDivisor(i + 2, 1); }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW);
    vao.n = ix.length;
    tex = {}; fbo = {}; rb = null; bloom = [];
    for (const k of ['sun', 'sky']) {
      const t = texture(SH, SH, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
      tex[k] = t; fbo[k] = target(t, gl.DEPTH_ATTACHMENT); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    }
    size = [0, 0];
  };

  const resize = () => {
    const r = canvas.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2) * scale;
    const w = Math.max(2, Math.round(r.width * d)), h = Math.max(2, Math.round(r.height * d));
    short = r.height < 480;
    if (w === size[0] && h === size[1]) return;
    size = [w, h]; canvas.width = w; canvas.height = h;
    if (rb) { rb.r.forEach((x) => gl.deleteRenderbuffer(x)); gl.deleteFramebuffer(rb.f); }
    for (const x of [fbo.now, fbo.sum, ...bloom]) if (x) { gl.deleteTexture(x.t); gl.deleteFramebuffer(x.f); }
    const f = gl.createFramebuffer(), rs = []; gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    const samples = Math.min(4, gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES)?.[0] || 0);
    for (const [fmt, at] of [[gl.RGBA16F, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) {
      const b = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, fmt, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, b); rs.push(b);
    }
    rb = { f, r: rs };
    fbo.now = colour(w, h); fbo.sum = colour(w, h); bloom = [];
    for (let i = 1; i <= 6; i++) bloom.push(colour(Math.max(2, w >> i), Math.max(2, h >> i)));
    count = 0;
  };

  /* ---------- day and night ---------- */
  const DAY = { bg: '#F3F6F2', sun: [1.2, 1.1, 0.97], sky: [0.33, 0.37, 0.4], wall: [0.8, 0.81, 0.79], bounce: 9 };
  const NIGHT = { bg: '#15211C', sun: [0.25, 0.325, 0.33], sky: [0.045, 0.066, 0.063], wall: [0.62, 0.66, 0.64], bounce: 62 };
  for (const t of [DAY, NIGHT]) t.bg = lin(t.bg);
  const ochre = lin('#F2B431');
  const dark = matchMedia('(prefers-color-scheme: dark)');
  let night = 0, nightGoal = 0;
  const theme = (now) => {
    nightGoal = (root.dataset.theme ? root.dataset.theme === 'dark' : dark.matches) ? 1 : 0;
    if (now || calm.matches || !shown) { night = nightGoal; count = 0; }
    wake();
  };

  /* ---------- frame ---------- */
  let count = 0, frame = 0, tilt = [0, 0], tiltGoal = [0, 0];
  const FINE = coarse ? 72 : 128;
  const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = (i / b) | 0; } return r; };
  const view = {};
  const side = matchMedia('(min-width: 40rem) and (min-aspect-ratio: 21/20)'); // same rule as the stylesheet

  const camera = (jx, jy) => {
    const [w, h] = size, wide = side.matches, a = w / h, low = side.matches && short;
    // Where the model stands on screen, and how tall 52 units are, as a share of the height.
    const cx = wide ? 0.36 + clamp((a - 1.6) * 0.1, 0, 0.04) : 0, cy = low ? 0.16 : wide ? 0.04 : 0.42;
    const tall = (wide ? (low ? 0.54 : 0.66) * Math.min(1, (a / 1.6) ** 1.4) : Math.min(0.4, a * 0.62)) * cam.zoom;
    const fov = 24 * Math.PI / 180, f = 1 / Math.tan(fov / 2), dist = (52 / tall) * f / 2;
    const yaw = 0.46 + tilt[0] * 0.13, pitch = 0.26 + tilt[1] * 0.07;
    const at = [cam.mx, cam.my, 0];
    const eye = [at[0] + Math.sin(yaw) * Math.cos(pitch) * dist, at[1] + Math.sin(pitch) * dist, Math.cos(yaw) * Math.cos(pitch) * dist];
    const near = dist * 0.3, far = dist * 6, p = new Float32Array(16);
    p[0] = f / a; p[5] = f; p[8] = -cx + jx / w; p[9] = -cy + jy / h; p[10] = (far + near) / (near - far); p[11] = -1; p[14] = 2 * far * near / (near - far);
    const V4 = look(eye, at, [0, 1, 0]);
    view.vp = mul(p, V4); view.eye = eye; view.p = p; view.v = V4;
  };
  const light = (dir) => {
    const R = 84, c = [cam.mx * 0.5, 28, 0], e = c.map((x, i) => x + dir[i] * 160);
    const v = look(e, c, Math.abs(dir[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0]);
    const o = new Float32Array([1 / R, 0, 0, 0, 0, 1 / R, 0, 0, 0, 0, -1 / 160, 0, 0, 0, -1, 1]);
    return mul(o, v);
  };
  const blit = (prog, out, set) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.f : null);
    gl.viewport(0, 0, out ? out.w : size[0], out ? out.h : size[1]);
    gl.useProgram(prog.p); gl.bindVertexArray(empty); set(prog.u); gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const use = (unit, t, u) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(u, unit); };

  const draw = (fine) => {
    const i = count + 1;
    for (let k = 0; k < N; k++) { const a = k * F, b = k * 12; for (let j = 0; j < 9; j++) inst[b + j] = cur[a + j]; }
    gl.bindBuffer(gl.ARRAY_BUFFER, ibuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, inst);

    const n = night, T = (k) => DAY[k].map((x, j) => mix(x, NIGHT[k][j], n));
    // The sun crosses the sky while the theme changes.
    const az = -0.62 - n * 0.35 + Math.sin(n * Math.PI) * -0.9, el = 0.6 + n * 0.2 - Math.sin(n * Math.PI) * 0.45;
    let sun = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)], sky = norm([0.12, 1, 0.3]);
    if (fine) {
      const r = Math.sqrt(halton(i, 2)) * 0.045, t = halton(i, 3) * 6.2832, x = norm(cross(sun, [0, 1, 0])), y = cross(x, sun);
      sun = norm(sun.map((s, j) => s + x[j] * Math.cos(t) * r + y[j] * Math.sin(t) * r));
      const h = halton(i, 5), q = halton(i, 7) * 6.2832, c = Math.sqrt(1 - h * h); sky = [c * Math.cos(q), h, c * Math.sin(q)];
    }
    camera(fine ? (halton(i, 2) - 0.5) * 2 : 0, fine ? (halton(i, 3) - 0.5) * 2 : 0);
    const ms = light(sun), mk = light(sky);

    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.bindVertexArray(vao);
    gl.useProgram(P.depth.p); gl.viewport(0, 0, SH, SH);
    for (const [k, m] of [['sun', ms], ['sky', mk]]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo[k]); gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(P.depth.u.uL, false, m); gl.drawElementsInstanced(gl.TRIANGLES, vao.n, gl.UNSIGNED_SHORT, 0, N);
    }

    // Twelve soft lights follow the ochre blocks around.
    const G = new Float32Array(48), per = OCHRE / 12;
    for (let k = 0; k < OCHRE; k++) {
      const g = Math.min(11, (k / per) | 0) * 4, a = (LIGHT + k) * F;
      for (let j = 0; j < 3; j++) G[g + j] += cur[a + j] / per; G[g + 3] += Math.min(1, cur[a + 3]) / per;
    }
    const bg = T('bg'), S = P.scene, u = S.u;
    gl.bindFramebuffer(gl.FRAMEBUFFER, rb.f); gl.viewport(0, 0, ...size);
    gl.clearColor(...bg, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(S.p);
    use(0, tex.sun, u.uSunMap); use(1, tex.sky, u.uSkyMap);
    gl.uniformMatrix4fv(u.uVP, false, view.vp); gl.uniformMatrix4fv(u.uSunM, false, ms); gl.uniformMatrix4fv(u.uSkyM, false, mk);
    gl.uniform3fv(u.uSun, sun); gl.uniform3fv(u.uSky, sky); gl.uniform3fv(u.uEye, view.eye);
    gl.uniform3fv(u.uSunC, T('sun')); gl.uniform3fv(u.uSkyC, T('sky')); gl.uniform3fv(u.uBg, bg); gl.uniform3fv(u.uWall, T('wall')); gl.uniform3fv(u.uOchre, ochre);
    gl.uniform1f(u.uNight, n); gl.uniform1f(u.uBounce, mix(DAY.bounce, NIGHT.bounce, n)); gl.uniform4fv(u.uG, G); gl.uniform1i(u.uFine, fine ? 1 : 0);
    gl.uniform1i(u.uFloor, 1); gl.disable(gl.CULL_FACE); gl.depthMask(false);
    gl.drawElementsInstanced(gl.TRIANGLES, vao.n, gl.UNSIGNED_SHORT, 0, 1);
    gl.uniform1i(u.uFloor, 0); gl.enable(gl.CULL_FACE); gl.depthMask(true);
    gl.drawElementsInstanced(gl.TRIANGLES, vao.n, gl.UNSIGNED_SHORT, 0, N);

    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    // While moving, keep the latest frame; at rest, average many lights into one soft picture.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rb.f); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fbo.now.f);
    gl.blitFramebuffer(0, 0, ...size, 0, 0, ...size, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    if (fine) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA); gl.blendColor(0, 0, 0, 1 / i);
      blit(P.copy, fbo.sum, (q) => use(0, fbo.now.t, q.uT)); gl.disable(gl.BLEND);
      count = i;
    } else count = 0;
    show();
  };
  const show = () => {
    const src = count ? fbo.sum : fbo.now;
    if (night > 0.01) {
      let from = src; const [w, h] = size;
      bloom.forEach((b, k) => { const s = from; blit(P.down, b, (q) => { use(0, s.t, q.uT); gl.uniform2f(q.uPx, 0.5 / (k ? s.w : w), 0.5 / (k ? s.h : h)); gl.uniform1i(q.uCut, k ? 0 : 1); }); from = b; });
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      for (let k = bloom.length - 1; k > 0; k--) blit(P.up, bloom[k - 1], (q) => { use(0, bloom[k].t, q.uT); gl.uniform2f(q.uPx, 1 / bloom[k].w, 1 / bloom[k].h); });
      gl.disable(gl.BLEND);
    }
    blit(P.show, null, (q) => {
      use(0, src.t, q.uA); use(1, bloom[0].t, q.uGlow);
      gl.uniform1f(q.uBloom, night > 0.01 ? 0.05 * night : 0);
    });
  };

  /* ---------- loop: runs only while something changes ---------- */
  let raf = 0, last = 0, debt = 0, manual = false, shown = true, slow = 0, stuck = 0, sound = false;
  function wake() { if (!raf && !manual && !document.hidden && shown && P) { last = 0; stuck = 0; raf = requestAnimationFrame(tick); } }
  const advance = (dt) => {
    let change = moving;
    debt = Math.min(debt + dt, 0.05);
    while (debt >= DT) { step(); debt -= DT; }
    change = change || moving;
    for (const j of [0, 1]) {
      const e = tiltGoal[j] - tilt[j];
      if (Math.abs(e) > 0.002) { tilt[j] += e * (1 - Math.exp(-dt * 7)); change = true; }
    }
    if (night !== nightGoal) { const d = dt / 1.1; night = nightGoal > night ? Math.min(1, night + d) : Math.max(0, night - d); change = true; }
    return change;
  };
  const quit = () => { cancelAnimationFrame(raf); raf = 0; P = null; root.classList.add('no-scene'); delete root.dataset.shape; };
  const tick = (t) => {
    raf = 0;
    if (document.hidden || !shown) return; // visibilitychange or the observer starts it again
    const gap = last ? (t - last) / 1000 : 1 / 60; last = t;
    slow = gap > 0.026 && gap < 0.3 ? slow + 1 : Math.max(0, slow - 1);
    if (slow > 14 && scale > 0.5) { scale *= 0.8; slow = 0; } // give up pixels before smoothness
    stuck = gap > 0.15 ? stuck + 1 : 0;
    if (stuck > 5) return quit(); // no real GPU: the still picture serves better
    resize();
    const change = advance(Math.min(0.05, gap));
    draw(!change);
    if (!sound) { // first frame: did this device accept every target and call?
      const whole = [rb.f, fbo.sun, fbo.sum.f].every((f) => { gl.bindFramebuffer(gl.FRAMEBUFFER, f); return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE; });
      if (!whole || gl.getError()) return quit();
      sound = true;
    }
    if (change || count < FINE) raf = requestAnimationFrame(tick);
  };

  /* ---------- pointer, headline and link ---------- */
  const locate = (e) => { // where the pointer meets the front of the model
    if (!view.v) return null;
    const { v, p, eye } = view, r = canvas.getBoundingClientRect();
    const x = (((e.clientX - r.left) / r.width) * 2 - 1 + p[8]) / p[0], y = (1 - ((e.clientY - r.top) / r.height) * 2 + p[9]) / p[5];
    const d = [0, 1, 2].map((i) => v[i * 4] * x + v[i * 4 + 1] * y - v[i * 4 + 2]), k = (6 - eye[2]) / d[2];
    return [eye[0] + d[0] * k, eye[1] + d[1] * k];
  };
  const pick = (name, from) => { if (!P) return; tour = []; to(name, from); };
  const events = () => {
    addEventListener('pointermove', (e) => {
      if (calm.matches) return;
      tiltGoal = [(e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1];
      const at = locate(e), near = e.target === canvas && at && Math.abs(at[0]) < 62 && at[1] > -12 && at[1] < 78;
      if (near) { poke.x = at[0]; poke.y = at[1]; }
      poke.want = near ? 1 : 0; moving = true; wake();
    }, { passive: true });
    const release = () => { poke.want = 0; moving = true; wake(); };
    document.addEventListener('pointerleave', () => { tiltGoal = [0, 0]; release(); });
    for (const k of ['pointerup', 'pointercancel']) addEventListener(k, (e) => { if (e.pointerType !== 'mouse') release(); });

    const cycle = ['mark', 'software', 'infrastructure', 'open'];
    canvas.addEventListener('click', (e) => pick(cycle[(cycle.indexOf(state) + 1) % 4], locate(e)));

    let back = 0;
    const hold = (el, name, on, off) => {
      el.addEventListener(on, (e) => { if (e.pointerType === 'touch') return; clearTimeout(back); pick(name); });
      el.addEventListener(off, (e) => { if (e.pointerType === 'touch') return; clearTimeout(back); back = setTimeout(pick, 380, 'mark'); });
    };
    document.querySelectorAll('[data-to]').forEach((el) => {
      hold(el, el.dataset.to, 'pointerenter', 'pointerleave');
      if (el.matches('a')) hold(el, el.dataset.to, 'focus', 'blur');
    });

    const button = document.getElementById('light');
    if (button) button.addEventListener('click', () => {
      const t = nightGoal ? 'light' : 'dark';
      root.dataset.theme = t;
      document.querySelectorAll('meta[name=theme-color]').forEach((m) => { m.content = t === 'dark' ? '#15211C' : '#F3F6F2'; });
      try { localStorage.setItem('theme', t); } catch { /* private mode */ }
      theme();
    });

    addEventListener('resize', () => { count = 0; wake(); });
    document.addEventListener('visibilitychange', wake);
    new IntersectionObserver((e) => { shown = e[e.length - 1].isIntersecting; wake(); }).observe(canvas); // scrolled past: rest
    addEventListener('pageshow', (e) => { if (e.persisted) { pick('mark'); wake(); } });
    dark.addEventListener('change', () => theme());
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); quit(); });
    canvas.addEventListener('webglcontextrestored', () => { floats(); build(); count = 0; root.classList.remove('no-scene'); root.dataset.shape = state; wake(); });
  };

  /* ---------- start ---------- */
  try { build(); } catch (e) { console.error(e); return fail(); }
  theme(true);
  let seen = false;
  try { seen = !!sessionStorage.getItem('seen'); sessionStorage.setItem('seen', '1'); } catch { /* private mode */ }
  if (calm.matches) snap(); else enter(!seen);
  window.lombello = {
    // Deterministic control, used by the capture scripts.
    get idle() { return !raf && !moving; }, get state() { return state; }, get count() { return count; },
    to: pick, snap, theme,
    hold() { manual = true; cancelAnimationFrame(raf); raf = 0; resize(); },
    play(dt) { resize(); draw(!advance(dt)); },
    still(name) { tour = []; if (name) { state = name; root.dataset.shape = name; } manual = true; cancelAnimationFrame(raf); raf = 0; resize(); snap(); tilt = [0, 0]; count = 0; for (let i = 0; i < FINE; i++) draw(true); },
    motion() { count = 0; draw(false); },
  };
  events();
  wake();
})();
