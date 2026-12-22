export function createChristmasScene({ gl, canvas, compilePrograms, buffer, attribute, cubeBuffer, cubeIndexBuffer, cubeIndices }) {
  // Orthographic coordinates: one unit is 1% of the landscape frame height.
  const tilt = .22;
  const [landscape, blocks, bloom, restore] = compilePrograms([
    [`#version 300 es
      uniform vec3 view;
      out vec2 world;
      void main() {
        vec2 uv=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
        world=(uv-vec2(.5,view.z))*view.xy;
        gl_Position=vec4(uv*2.-1.,0.,1.);
      }`, `#version 300 es
      precision highp float;
      in vec2 world;
      out vec4 color;
      float hash(vec2 p) {
        vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
        q+=dot(q,q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
      float noiseAt(vec2 p) {
        vec2 cell=floor(p), f=smoothstep(0.,1.,fract(p));
        return mix(mix(hash(cell),hash(cell+vec2(1,0)),f.x),
                   mix(hash(cell+vec2(0,1)),hash(cell+1.),f.x),f.y);
      }
      void main() {
        float x=floor(world.x*2.)*.5,y=world.y;
        float haze=exp(-max(y-23.,0.)*.065);
        vec3 c=vec3(.009,.018,.053)+vec3(.19,.28,.46)*haze;
        c+=vec3(.28,.12,.065)*haze*haze;
        vec2 star=world/2.;
        if(hash(floor(star))>.92 && length(fract(star)-.5)<.038) c+=.45;
        for(int i=0;i<3;i++) {
          float t=float(i),u=x+117.*t;
          float ridge=32.-5.*t+4.*sin(u*.09)+2.*sin(u*.23)+sin(u*.51);
          float fir=hash(vec2(floor(u/2.),t))*5.*(1.-abs(fract(u/2.)-.5)*2.);
          if(y<floor((ridge+fir)*2.)*.5) c=vec3(.16,.22,.36)-t*vec3(.061,.078,.112);
        }
        if(y<19.+sin(x*.075)) {
          vec2 tile=floor(world*vec2(.72,3.)+vec2(y*.9,0.));
          vec2 p=tile*vec2(.075,.055);
          float drift=.27*noiseAt(p)+.13*noiseAt(mat2(1.8,1.3,-1.3,1.8)*p+17.);
          float light=exp(-length(world*vec2(.045,.13)));
          c=vec3(.125,.19,.315)*(.64+drift+.15*hash(tile));
          c+=vec3(.77,.43,.18)*light;
          c*=.34+.66*smoothstep(0.,10.,length(world*vec2(.58,2.)));
          c*=.2+.8*smoothstep(-24.,-4.,y);
        }
        color=vec4(c+(hash(gl_FragCoord.xy)-.5)/255.,1.);
      }`],
    [`#version 300 es
      layout(location=0) in vec3 corner;
      layout(location=1) in vec3 normal;
      layout(location=2) in vec3 center;
      layout(location=3) in vec3 size;
      layout(location=4) in vec3 tint;
      layout(location=5) in float bend;
      uniform vec3 view;
      out vec3 rgb;
      void main() {
        vec3 p=corner*size;
        p.xz=mat2(.94,.342,-.342,.94)*p.xz;
        p+=center;
        p.y+=bend;
        gl_Position=vec4(2.*p.x/view.x,2.*((p.y-${tilt}*p.z)/view.y+view.z)-1.,-(p.z+p.y*.22)/200.,1.);
        rgb=tint*dot(normal,vec3(.52,1.18,.87));
      }`, `#version 300 es
      precision mediump float;
      in vec3 rgb;
      out vec4 color;
      void main() { color=vec4(rgb,1.); }`],
    [`#version 300 es
      layout(location=2) in vec3 center;
      layout(location=3) in float radius;
      layout(location=4) in vec3 tint;
      uniform vec3 view;
      out vec2 uv;
      out vec3 rgb;
      void main() {
        uv=vec2((gl_VertexID&1)==0?-1.:1.,gl_VertexID<2?-1.:1.);
        vec2 p=center.xy+uv*radius;
        gl_Position=vec4(2.*p.x/view.x,2.*(p.y/view.y+view.z)-1.,-center.z/200.,1.);
        rgb=tint;
      }`, `#version 300 es
      precision mediump float;
      in vec2 uv;
      in vec3 rgb;
      out vec4 color;
      void main() {
        float d2=dot(uv,uv);
        if(d2>=1.) discard;
        color=vec4(rgb*(1.-sqrt(d2))/(1.+35.*d2),1.);
      }`],
    [`#version 300 es
      out vec2 uv;
      void main() {
        uv=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
        gl_Position=vec4(uv*2.-1.,0.,1.);
      }`, `#version 300 es
      precision highp float;
      in vec2 uv;
      uniform sampler2D staticColor;
      uniform sampler2D staticDepth;
      out vec4 color;
      void main() {
        color=texture(staticColor,uv);
        gl_FragDepth=texture(staticDepth,uv).r;
      }`]
  ]);
  gl.useProgram(restore);
  gl.uniform1i(gl.getUniformLocation(restore, "staticColor"), 1);
  gl.uniform1i(gl.getUniformLocation(restore, "staticDepth"), 2);
  function batch(halos = false, initial = 256) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    if (!halos) {
      gl.bindBuffer(gl.ARRAY_BUFFER, cubeBuffer);
      attribute(0, 3, 24, 0);
      attribute(1, 3, 24, 12);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cubeIndexBuffer);
    }
    const vbo = buffer([]), stride = halos ? 28 : 36, floats = stride / 4;
    attribute(2, 3, stride, 0, 1);
    attribute(3, halos ? 1 : 3, stride, 12, 1);
    attribute(4, 3, stride, stride - 12, 1);
    let data = new Float32Array(initial * floats), len = 0, gpuCap = 0, count = 0;
    function ensure(extra) {
      if (len + extra <= data.length) return;
      let next = data.length || 256;
      while (next < len + extra) next *= 2;
      const grown = new Float32Array(next);
      grown.set(data.subarray(0, len));
      data = grown;
    }
    return {
      vao,
      get data() { return data; },
      get length() { return len; },
      clear() { len = 0; },
      push9(a, b, c, d, e, f, g, h, i) {
        ensure(9);
        data[len++] = a; data[len++] = b; data[len++] = c;
        data[len++] = d; data[len++] = e; data[len++] = f;
        data[len++] = g; data[len++] = h; data[len++] = i;
      },
      push7(a, b, c, d, e, f, g) {
        ensure(7);
        data[len++] = a; data[len++] = b; data[len++] = c;
        data[len++] = d; data[len++] = e; data[len++] = f; data[len++] = g;
      },
      upload(usage = gl.STREAM_DRAW) {
        count = len / floats;
        if (!count) return;
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        if (usage === gl.STATIC_DRAW) {
          gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, len), usage);
          gpuCap = len;
        } else if (len > gpuCap) {
          gpuCap = data.length;
          gl.bufferData(gl.ARRAY_BUFFER, gpuCap * 4, usage);
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, len);
        } else {
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, len);
        }
      },
      draw() {
        if (!count) return;
        gl.bindVertexArray(vao);
        if (halos) gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
        else gl.drawElementsInstanced(gl.TRIANGLES, cubeIndices.length, gl.UNSIGNED_SHORT, 0, count);
      }
    };
  }
  const scenery = batch(false, 41000), moving = batch(false, 4096), tracks = batch(false, 512);
  const staticHalos = batch(true, 256), halos = batch(true, 256);
  let target = scenery, haloTarget = staticHalos;
  const { sin, cos, PI, exp, floor } = Math;
  const clamp = n => Math.max(0, Math.min(n, 1));
  const ease = n => clamp(n) ** 2 * (3 - 2 * clamp(n));
  let seed = 712;
  function random() {
    seed = seed * 16807 % 2147483647;
    return seed / 2147483647;
  }
  const bulbs = [], caps = [], branches = [], tips = [];
  function box(x, y, z, w, h, d, color, k = 1) {
    target.push9(x, y, z, w, h, d, (color >> 16) * k / 255, (color >> 8 & 255) * k / 255, (color & 255) * k / 255);
  }
  function cube(x, y, z, size, color, k) {
    box(x, y, z, size, size, size, color, k);
  }
  function glow(x, y, z, radius, k) {
    haloTarget.push7(x, y - tilt * z, z + y * tilt + 2, radius, k, k * .52, k * .12);
  }

  const chimneys = [], smoke = batch(false, 128);
  function fairyLights(x, y, z, s, colored) {
    const colors = [0xff6250, 0xffda85, 0x6bd9af, 0x92bfff];
    for (let j = -4; j <= 4; j++) {
      const bx = x+(.94*j-1.12)*s, bz = z+(.342*j+3.12)*s;
      const by = y-(.36+.36*cos(j*.78))*s;
      const tint = colored ? colors[(j+4)%colors.length] : 0xffdf9c;
      cube(bx, by, bz, .43*s, tint, 1.22);
      haloTarget.push7(bx, by-tilt*bz, bz+by*tilt+1, 1.65*s,
        (tint>>16)/850, (tint>>8 & 255)/850, (tint & 255)/850);
    }
  }
  function candyCane(x, z, s, side) {
    const unit = .48*s;
    for (let j = 0; j < 13; j++) {
      const dx = Math.min(3, Math.max(0, j-7));
      const dy = j < 8 ? j : j < 10 ? 8 : 17-j;
      cube(x+side*dx*unit, (dy+.5)*unit, z, unit*1.1, j%3 ? 0xc33437 : 0xffedd2);
    }
  }
  function chimneySmoke() {
    target = smoke;
    smoke.clear();
    for (const { x, y, z, s } of chimneys) {
      for (let j = 0; j < 15; j++) {
        const t = (time*.16+j/15+Math.abs(x))%1;
        const drift = t*(4*t+1.4*sin(8*t-time*1.6+x));
        cube(x+drift*s, y+10*t*s, z, (.76+t)*s, 0x344052, .72*(1-t)**2);
      }
    }
    smoke.upload();
    smoke.draw();
  }

  // Stagger the cottages along two hills, with separate lit panes and stepped gables.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 21; i++) {
      const x = side * (16 + i * 5.6 + random() * 2), z = -62 - (i % 2) * 14 - random() * 6;
      const s = .64 + random() * .38, tower = i === (side < 0 ? 4 : 8);
      const h = tower ? 14 : 4 + random() * 2, w = tower ? 4 : 7;
      const wall = [0x654553, 0x46364a, 0x815141][i % 3];
      box(x, h*s/2, z, w*s, h*s, 5*s, wall);
      for (let j = 0; j < (tower ? 14 : 7); j++) {
        const width = (w + 2) * (1 - j / (tower ? 14 : 7));
        box(x, (h + j*.58)*s, z, width*s, .72*s, 6*s, j ? 0x607697 : 0x27263a, .8 + random()*.25);
      }
      if (!tower) {
        box(x+2*s, (h+2)*s, z, s, 4*s, s, 0x382739);
        const strand = side < 0 && i < 8 ? i+1 : i;
        if (strand%4 === 2) fairyLights(x, h*s, z, s, (strand%8 === 2) === (side > 0));
        if (i%8 === (side < 0 ? 5 : 2)) candyCane(x-side*2.6*s, z+7*s, s, side);
        if (i%5 === (side < 0 ? 2 : 1)) chimneys.push({ x: x+2*s, y: (h+4)*s, z, s });
      }
      for (let j = -1; j <= 1; j++) {
        if (tower && j || random() < .15) continue;
        const wx = x + (j*2 - .95)*s, wz = z + (3 + j*.73)*s, wy = (h-2)*s;
        box(wx, wy, wz, 1.05*s, 1.65*s, .35*s, 0xffbb62, 1.36);
        glow(wx, wy, wz, 5*s, .68);
      }
      glow(x, 0, z+5, 9, .26);
    }
  }
  const snow = 0xb7cfea;
  function fir(x, z, height) {
    const unit = height / 36;
    box(x, height*.48, z, unit*2, height*.96, unit*2, 0x291e29);
    for (let tier = 0; tier < 8; tier++) {
      const radius = (10-tier*1.22)*unit;
      for (let j = 0; j < 13; j++) {
        const a = j*.483 + tier;
        const length = radius*(.86+.34*random());
        for (let r = 0; r < length; r += unit*1.25) {
          const bx = x+r*cos(a), bz = z+r*sin(a), by = (12+tier*3.5)*unit-r*.84+random()*unit;
          cube(bx, by, bz, unit*2.1, 0x102737, .6+random()*.65);
          if (random() < .76) box(bx, by+unit*1.26, bz, unit*2, unit, unit*2, snow, .26+random()*.31);
        }
      }
    }
  }
  for (const tree of [[-32,-22,23],[36,-26,28],[46,-18,17],[-55,-13,35],[-64,-20,21],[74,-8,39],[-86,-4,46],[98,-14,31]]) fir(...tree);

  box(0, 30, 0, 4, 60, 4, 0x58342a);
  function ornament(x, y, z, color) {
    box(x, y+1.5, z, .25, 1.5, .25, 0xc5924c);
    cube(x, y+1, z, .53, 0xffce73);
    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) {
        if (i*i+j*j > 5) continue;
        const depth = Math.sqrt(6-i*i-j*j);
        cube(x+i*.43, y+j*.43, z+depth*.43, .51, color, .61+.12*j-.08*i+.16*depth);
      }
    }
    cube(x-.4, y+.56, z+1.14, .37, 0xfff4cd, 1.4);
  }
  // Keep the static mesh. Only stream vertical offsets while the branches spring back.
  const colors = [0xffb438,0xd5deed,0xa54f22];
  const colorBag = [];
  function nextColor() {
    if (!colorBag.length) colorBag.push(...colors, ...colors);
    return colorBag.splice(floor(random()*colorBag.length), 1)[0];
  }
  for (let tier = 0; tier < 10; tier++) {
    const radius = 23-tier*2.16, base = 9+tier*5.55;
    const count = Math.ceil(radius*1.65)+5;
    const first = branches.length;
    const atAngle = a => branches[first+Math.min(count-1,floor(a*count/PI))];
    for (let b = 0; b < count; b++) {
      const angle = (b+random()*.55)*PI/count, length = radius*(.88+random()*.17);
      const lift = random()*2, frost = random()*.6;
      const branch = { last: -20, flex: -20, bend: 0, start: scenery.length/9, length, attachments: [] };
      branches.push(branch);
      for (let r = 0; r < length; r += .96) {
        const t = r/length, width = (1-t)*2.2+.55;
        for (let j = -floor(width); j <= floor(width); j++) {
          const x = cos(angle)*r - sin(angle)*j, z = sin(angle)*r + cos(angle)*j;
          const y = base + lift + Math.min(8, length)*(.96-t*t) - Math.abs(j)*.68 + random()*.9;
          cube(x, y, z, 1.55, 0x154538, (.31+random()*.64)*(.55+.6*t));
          cube(x, y-1.15, z, 1.43, 0x10332e, .4+random()*.58);
          if (t > .47 && j === 0) tips.push({ x, y: y-z*tilt, branch });
          if (t > .45 && random() < frost+.21) {
            const k = .46+random()*.46;
            caps.push({ x, y: y+1, z, branch, t, r: (snow>>16)*k/255, g: (snow>>8 & 255)*k/255, b: (snow & 255)*k/255, phase: random()*6 });
          }
        }
      }
      branch.end = scenery.length/9;
    }
    const spans = Math.max(1, Math.round(radius/5)), steps = Math.ceil(radius*PI/.42);
    const phase = tier*.31;
    for (let j = 0; j <= steps; j++) {
      const a = PI*j/steps, r = radius+.75;
      const x = cos(a)*r, z = sin(a)*r;
      const y = base + .4 + cos(a*spans*2+phase)*1.52 + cos(a+tier)*1.1;
      const branch = atAngle(a), start = scenery.length/9;
      cube(x, y, z, .43, 0x896030);
      branch.attachments.push({ start, end: start+1 });
      if (j % 6 === 0) bulbs.push({ x, y, z: z+.28, branch, phase: random()*PI*2 });
    }
    if (tier < 9) {
      const n = Math.ceil(radius*.34);
      for (let j = 0; j < n; j++) {
        const a = PI*(j+.32+random()*.36)/n;
        const start = scenery.length/9;
        ornament((radius-.4)*cos(a), base+3.1+random()*1.35, (radius+1)*sin(a), nextColor());
        atAngle(a).attachments.push({ start, end: scenery.length/9 });
      }
    }
  }
  for (let i = -9; i <= 9; i++) {
    for (let j = -9; j <= 9; j++) {
      const a = Math.abs((Math.atan2(i,j)+PI*2.2)%(PI*.4)-PI*.2);
      if (Math.hypot(i,j)*sin(a+PI*.1) < 2.8) cube(i*.52, 65+j*.52, 5, .58, 0xffbd36, 1.15+random()*.48);
    }
  }
  glow(0,65,5,19,1.15);
  scenery.upload(gl.STATIC_DRAW);
  staticHalos.upload(gl.STATIC_DRAW);
  haloTarget = halos;
  const bends = new Float32Array(scenery.length/9), weights = new Float32Array(bends.length);
  const sceneryData = scenery.data;
  for (const branch of branches) {
    for (let i = branch.start; i < branch.end; i++) {
      weights[i] = clamp(Math.hypot(sceneryData[i*9], sceneryData[i*9+2])/branch.length)**2;
    }
  }
  gl.bindVertexArray(scenery.vao);
  const bendBuffer = buffer(bends);
  attribute(5, 1, 4, 0, 1);
  gl.bindVertexArray(null);
  const settledSnow = batch(false, caps.length);
  for (const { x,y,z,r,g,b } of caps) settledSnow.push9(x,y,z,1.48,.87,1.48,r,g,b);
  settledSnow.upload(gl.STATIC_DRAW);
  let tipsMinX = Infinity, tipsMaxX = -Infinity, tipsMinY = Infinity, tipsMaxY = -Infinity;
  for (const tip of tips) {
    if (tip.x < tipsMinX) tipsMinX = tip.x;
    if (tip.x > tipsMaxX) tipsMaxX = tip.x;
    if (tip.y < tipsMinY) tipsMinY = tip.y;
    if (tip.y > tipsMaxY) tipsMaxY = tip.y;
  }
  let flexing = false, snowSettlesAt = 0;
  function swayBranches() {
    if (!flexing) return;
    flexing = false;
    let first = bends.length, end = 0;
    for (const branch of branches) {
      const age = time-branch.flex;
      if (age > 1 && !branch.bend) continue;
      branch.bend = age > 1 ? 0 : -1.35*sin(22*age)*exp(-4.8*age);
      if (age <= 1) flexing = true;
      for (let i = branch.start; i < branch.end; i++) bends[i] = weights[i]*branch.bend;
      first = Math.min(first, branch.start);
      end = Math.max(end, branch.end);
      for (const item of branch.attachments) {
        bends.fill(branch.bend*.7, item.start, item.end);
        end = Math.max(end, item.end);
      }
    }
    if (end <= first) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, bendBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, first*bends.BYTES_PER_ELEMENT, bends, first, end-first);
  }
  const flakes = [];
  let width, height, baseLine, time = 0, pointer = null;
  let firstShake = 0, lastShake = -10, danceStart = -20;
  const walkTime = 2.2, starTime = 2.9, runTime = 1.65;
  const peeks = [0,0,0];
  const staticTarget = { framebuffer: gl.createFramebuffer(), color: gl.createTexture(), depth: gl.createTexture() };
  for (const tex of [staticTarget.color, staticTarget.depth]) {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  let staticDirty = true, cachedSettled = false;
  const snowR = (snow >> 16) / 255, snowG = (snow >> 8 & 255) / 255, snowB = (snow & 255) / 255;
  function resize() {
    const aspect = canvas.width / canvas.height;
    // Leave room below the dance for the GitHub link and above the star for the controls.
    baseLine = Math.min(.42, Math.max(.25, .12+92/innerHeight));
    const top = innerWidth < 430 ? 228/innerHeight : .09;
    height = Math.max(108, 76/aspect, 71 / Math.max(.34, 1-baseLine-top));
    width = aspect * height;
    for (const program of [landscape, blocks, bloom]) {
      gl.useProgram(program);
      gl.uniform3f(gl.getUniformLocation(program, "view"), width, height, baseLine);
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, staticTarget.color);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, staticTarget.depth);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, canvas.width, canvas.height, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, staticTarget.framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, staticTarget.color, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, staticTarget.depth, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    staticDirty = true;
    flakes.length = 0;
    for (let i = 0; i < Math.min(2600, width*height*.088); i++) {
      const depth = random();
      const x = (random()-.5)*width, y = (random()-baseLine)*height;
      const size = .12+.43*depth**4, phase = random()*6, offset = sin(phase);
      const brightness = .4+.44*offset**2+size*.5;
      flakes.push({ x, y, z: depth*156-56, size, phase, vx: 0, vy: 0,
        speed: 5+size*14+offset, r: snowR*brightness, g: snowG*brightness, b: snowB*brightness });
    }
  }
  function point(event) {
    return { x: (event.clientX/innerWidth-.5)*width, y: (1-baseLine-event.clientY/innerHeight)*height };
  }
  function pointermove(event) {
    const end = point(event), start = pointer;
    pointer = end;
    if (!start) return;
    const dx = end.x-start.x, dy = end.y-start.y, length2 = dx*dx+dy*dy;
    if (!length2) return;
    const force = 8 / Math.max(1,Math.sqrt(length2)/4);
    const minX = Math.min(start.x, end.x), maxX = Math.max(start.x, end.x);
    const minY = Math.min(start.y, end.y), maxY = Math.max(start.y, end.y);
    // Sweep the entire stroke, including the space between sparse touch events.
    function distanceSquared({ x, y }) {
      const t = clamp(((x-start.x)*dx+(y-start.y)*dy)/length2);
      return (x-start.x-t*dx)**2+(y-start.y-t*dy)**2;
    }
    const fMinX = minX-12, fMaxX = maxX+12, fMinY = minY-12, fMaxY = maxY+12;
    for (const f of flakes) {
      if (f.x < fMinX || f.x > fMaxX || f.y < fMinY || f.y > fMaxY) continue;
      const d2 = distanceSquared(f);
      if (d2 >= 12*12) continue;
      const impulse = (1-Math.sqrt(d2)/12)**2 * force;
      f.vx = Math.max(-55, Math.min(55, f.vx+dx*impulse));
      f.vy = Math.max(-55, Math.min(55, f.vy+dy*impulse));
    }
    if (maxX < tipsMinX-3.2 || minX > tipsMaxX+3.2 || maxY < tipsMinY-3.2 || minY > tipsMaxY+3.2) return;
    let hit = false;
    const tMinX = minX-3.2, tMaxX = maxX+3.2, tMinY = minY-3.2, tMaxY = maxY+3.2;
    for (const tip of tips) {
      if (tip.x < tMinX || tip.x > tMaxX || tip.y < tMinY || tip.y > tMaxY) continue;
      if (distanceSquared(tip) > 3.2**2) continue;
      hit = true;
      if (time-tip.branch.flex > .28) {
        tip.branch.flex = time;
        flexing = true;
      }
      if (time-tip.branch.last > 4.5) tip.branch.last = time;
    }
    if (!hit) return;
    snowSettlesAt = time+5;
    if (time-danceStart > walkTime+starTime+runTime) {
      if (time-lastShake > .72) firstShake = time;
      lastShake = time;
      if (time-firstShake >= 5) danceStart = time;
    }
  }
  function resetPointer() {
    pointer = null;
    lastShake = -10;
  }
  function snowfall(dt) {
    const damping = exp(-3*dt), halfW = width/2, lowY = -height*baseLine, highY = height*(1-baseLine);
    for (const f of flakes) {
      f.x += dt*(f.vx+1.8+sin(time+f.phase)*2.4);
      f.y += dt*(f.vy-f.speed);
      f.vx *= damping;
      f.vy *= damping;
      if (f.x > halfW) f.x -= width;
      if (f.x < -halfW) f.x += width;
      if (f.y < lowY) f.y += height;
      if (f.y > highY) f.y -= height;
      moving.push9(f.x, f.y+f.z*tilt, f.z, f.size, f.size, f.size, f.r, f.g, f.b);
    }
    if (time >= snowSettlesAt) return;
    for (const { x,y,z,branch,t,r,g,b,phase } of caps) {
      const age = time-branch.last;
      const cover = ease((age-2.5-phase*.12)/1.7);
      if (cover) moving.push9(x,y+branch.bend*t*t,z,1.48*cover,.87*cover,1.48*cover,r,g,b);
      if (age < 2) {
        const drop = y+age*(3+sin(phase)*5-23*age);
        if (drop > 0) {
          const s = .84*(1-age*.5);
          moving.push9(x+age*cos(phase)*7, drop, z+age*12, s, s, s, r*1.3, g*1.3, b*1.3);
        }
      }
    }
  }
  const footprints = [];
  function drawTracks() {
    if (!footprints.length) return;
    const sinceReturn = time-danceStart-walkTime-starTime-runTime;
    const fillTime = time+3*Math.max(0, sinceReturn);
    while (footprints.length && fillTime-footprints[0].at >= 12) footprints.shift();
    if (!footprints.length) return;
    target = tracks;
    tracks.clear();
    for (const { x, z, fx, fz, at } of footprints) {
      const depth = 1-ease((fillTime-at-3)/9);
      box(x+fx*.42, -.12*depth, z+fz*.42, 1.2, .22*depth, 1.38, 0x796054, .72*depth);
      box(x-fx*.84, -.09*depth, z-fz*.84, .92, .16*depth, .82, 0x654e42, .72*depth);
    }
    tracks.upload();
    // Darken just the terrain, preserving the tree's pool of warm light.
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_COLOR);
    tracks.draw();
    // A low lip of displaced snow catches light along the near edge of the print.
    tracks.clear();
    for (const { x, z, fx, fz, at } of footprints) {
      const depth = 1-ease((fillTime-at-3)/9);
      box(x+fx*.42, .08*depth, z+fz*.42+1.55, 1.12, .16*depth, .54, 0x253044, depth*.64);
    }
    tracks.upload();
    gl.blendFunc(gl.ONE, gl.ONE);
    tracks.draw();
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }
  const radius = 10, depthScale = 1.65;
  function gnome(x, z, facing, coat, lean, stride, step, link, hop, landing) {
    const fx = sin(facing), fz = cos(facing);
    const sink = .42*(1-ease(hop/.6));
    const y = hop + .38*stride*Math.abs(sin(step)) - sink;
    const sway = .38*lean + .68*sin(step)*stride;
    box(x, .06, z, 4.7, .12, 2.8, 0x1d2239);
    for (const side of [-1,1]) {
      const swing = side*stride*cos(step), lift = stride*Math.max(0,side*sin(step));
      const across = side + link*swing, forward = .28 - (1-link)*swing*1.65;
      const footX = x+fz*across+fx*forward, footZ = z-fx*across+fz*forward;
      // Clip the sole at the snow surface until the boot lifts clear.
      const sole = Math.max(0, hop+lift*1.18-sink);
      const ankle = hop+lift*1.18+1.1-sink;
      box(footX, (sole+ankle)/2, footZ, 1.45, ankle-sole, 1.9, 0x401e1c);
      if (landing && (link === 1 || lift === 0)) {
        footprints.push({ x: footX, z: footZ, fx, fz, at: time });
      }

      // In a hexagon each pair of mittens meets halfway along the same chord.
      const reach = side*(2.28*(1-link)+link*radius*Math.sqrt(3)/4);
      const ahead = swing*(1-link)+link*radius/4;
      const handX = fz*reach+fx*ahead, handZ = (fz*ahead-fx*reach)*(1+link*(depthScale-1));
      const handY = 2.55+.95*link+.55*lift*(1-link);
      for (let j = 1; j < 7; j++) {
        const t = j/7;
        cube(x+handX*t,y+3+(handY-3)*t,z+handZ*t,1.25,coat);
      }
      cube(x+handX,y+handY,z+handZ,1.32,0xffbd82);
    }
    box(x, y+2.3, z, 2.7+1.2*Math.abs(fz), 3, 2.7+1.2*Math.abs(fx), coat);
    x += lean*2.2;
    for (let j = 0; j < 4; j++) {
      for (let k = j-3; k <= 3-j; k++) {
        cube(x+fx*1.65+fz*k*.42,y+4-j*.62,z+fz*1.65-fx*k*.42,.82,0xffecd2);
      }
    }
    cube(x+fx*2.24, y+4.26, z+fz*2.24, 1.26, 0xffac75);
    for (let j = 0; j < 6; j++) {
      const size = 4.5-j*.7;
      box(x+sway*j*j*.05, y+4.98+j*.74, z, size, .87, size*.8, coat, 1.12);
    }
    cube(x+sway*1.5, y+9.4, z, 1.12, 0xffebbf);
  }
  function visitors(dt) {
    const age = time-danceStart, beat = age-walkTime, exit = beat-starTime;
    const performing = exit < runTime;
    if (beat >= 0 && exit < 3) shootingStar(beat);
    const turn = PI*ease(beat/starTime);
    const link = ease(1+beat/.3)-ease(exit/.22);
    const rhythm = beat*PI*6/starTime;
    for (let i = 0; i < (performing ? 6 : 3); i++) {
      const side = i%2 ? 1 : -1;
      const coat = [0xde3024,0x228a78,0xcf671b][i%3];
      if (i < 3) {
        const reveal = time-lastShake < .72 && lastShake-firstShake >= 1.25*(i+1);
        peeks[i] += (Number(reveal)-peeks[i])*(1-exp(-dt*6));
        if (!performing && peeks[i] < .01) continue;
      }
      const peek = performing ? Number(i<3) : peeks[i];
      const homeX = side*(12+(i===2 ? 8 : 11)*peek);
      const homeZ = [-29,-36,-66,-58,-48,-47][i];
      if (!performing) {
        gnome(homeX,homeZ,0,coat,side*peek,0,0,0,0);
        continue;
      }
      // Walk around the skirt, turn inward, then leave on the opposite side after half a turn.
      const a = [2,1,4,5,3,0][i]*PI/3+turn;
      const approach = ease((age-.1*i)/(walkTime-.1*i));
      const lane = [0,0,2,2,1,1][i];
      const retreat = ease((exit-.2-.18*lane)/(runTime-.56));
      const ring = approach-retreat;
      const x = homeX*(1-approach)-side*11*retreat+radius*cos(a)*ring+
        side*(12*sin(PI*approach)-(16+lane*2)*sin(PI*retreat));
      const z = homeZ*(1-approach)+(42+radius*depthScale*sin(a))*ring-40*retreat;
      const walk = ease(approach*8)*ease((1-approach)*5);
      const run = ease(retreat*10)*ease((1-retreat)*5);
      const inward = Math.atan2(-cos(a),-sin(a));
      const face = inward*ease(1+beat/.48) + side*walk*(.72*cos(PI*approach)-.4);
      const back = face < 0 ? -PI : PI;
      const facing = face+(back-face)*ease(exit/.32)+side*run*.7*cos(PI*retreat);
      const speed = beat < -.3 ? 14 : exit > .22 ? 21 : PI*6/starTime;
      const step = beat < -.3 ? age*speed+i : exit > .22 ? exit*speed+i : rhythm;
      const stride = walk+run+.65*link;
      const lean = side*peek*(1-ease(approach*5));
      // Each half-cycle plants one boot while walking, both after a dance hop.
      const landing = stride > .2 && floor(step/PI) !== floor((step-dt*speed)/PI);
      gnome(x,z,facing,coat,lean,stride,step,link,link*Math.abs(sin(rhythm))*1.1,landing);
    }
  }
  function shootingStar(age) {
    for (let i = 0; i < 750; i++) {
      const t = i/750, elapsed = age-t*starTime;
      if (elapsed < 0 || elapsed > 3) continue;
      const x = (t-.5)*width;
      const y = height*(1-baseLine-.18+.14*sin(t*PI)-.07*t);
      const flicker = .65+.35*sin(time*12+i*42);
      const k = (1-elapsed/3)**2;
      cube(x+sin(i)*elapsed, y-tilt*90+cos(i*21)*elapsed*3-elapsed**2, -90, (.18+.44*flicker)*k, 0xffe390, k*flicker*2);
      if (i%8 === 0) glow(x,y-tilt*90,-90,4,.4*k);
      if (elapsed < starTime/750) {
        for (let j = -6; j <= 6; j++) {
          const size = 1.6-.21*Math.abs(j);
          cube(x+j*.58,y-tilt*90,-90,size,0xffebae,1.8);
          cube(x,y-tilt*90+j*.5,-90,size,0xffebae,1.8);
        }
        glow(x,y-tilt*90,-90,16,1.65);
      }
    }
  }
  function render(dt) {
    time += dt;
    target = moving;
    moving.clear();
    halos.clear();
    swayBranches();
    snowfall(dt);
    for (const { x,y,z,phase,branch } of bulbs) {
      const k = 1+.19*sin(time*2.3+phase)+.1*sin(time*3.6+phase*2);
      const by = y+branch.bend*.7;
      cube(x,by,z,.81,0xffdb72,1.7*k);
      glow(x,by,z,5.8,.85*k);
    }
    visitors(dt);
    moving.upload();
    halos.upload();
    const settled = time >= snowSettlesAt;
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    if (flexing) {
      staticDirty = true;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.bindVertexArray(null);
      gl.useProgram(landscape);
      gl.drawArrays(gl.TRIANGLES,0,3);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(blocks);
      scenery.draw();
    } else {
      if (staticDirty || cachedSettled !== settled) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, staticTarget.framebuffer);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.bindVertexArray(null);
        gl.useProgram(landscape);
        gl.drawArrays(gl.TRIANGLES,0,3);
        gl.enable(gl.DEPTH_TEST);
        gl.useProgram(blocks);
        scenery.draw();
        if (settled) settledSnow.draw();
        staticDirty = false;
        cachedSettled = settled;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.ALWAYS);
      gl.depthMask(true);
      gl.useProgram(restore);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, staticTarget.color);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, staticTarget.depth);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES,0,3);
      gl.depthFunc(gl.LESS);
      gl.activeTexture(gl.TEXTURE0);
      gl.useProgram(blocks);
    }
    drawTracks();
    moving.draw();
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE,gl.ONE);
    chimneySmoke();
    gl.useProgram(bloom);
    staticHalos.draw();
    halos.draw();
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.bindVertexArray(null);
  }
  return { resize, render, pointermove, resetPointer, pointerleave: resetPointer,
    pointerdown(event) { pointer = point(event); },
    pointerup() { pointer = null; }
  };
}
