// Native WebGL 2. All geometry, light, and motion are generated here.
const canvas = document.querySelector('canvas');
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'low-power' });

if (!gl) {
  document.querySelector('#fallback').style.display = 'grid';
} else {
  start(gl);
}

function start(gl) {
  // Shared by rendering and simulation so hit tests follow the visible curtain.
  const streamPath = `
    vec3 streamPoint(vec3 parcel,float travel,float clock,out float u,out float merge,out float angle) {
      u=(sqrt(1.+24.*travel)-1.)/4.;
      float k=1.-u;
      // Leave inside the photosphere; arrive tangent to clockwise disk flow.
      vec3 a=vec3(-1.95,.97,.04), b=vec3(-.45,.52,.04);
      vec3 c=vec3(2.45,-.864,.15), d=vec3(3.8,-.27,1.5);
      vec3 path=k*k*k*a+3.*k*k*u*b+3.*k*u*u*c+u*u*u*d;
      // Bury a broad launch region in the star, blending into the existing path.
      float launch=1.-smoothstep(0.,.24,u);
      path+=vec3(-.65,.195,0.)*launch;
      // Foreground bow has zero offset and slope at both joins.
      path+=vec3(0.,1.14,2.775)*16.*u*u*k*k;
      float width=.28+.26*sin(u*3.14159)+.55*launch;
      merge=smoothstep(.65,1.,u);
      vec3 spread=vec3(sin(u*11.+parcel.z)*.018,
        (parcel.y+sin(u*9.+parcel.z)*.16)*width,
        (parcel.y*.45+sin(u*7.+parcel.z)*.12)*width);
      spread.y=mix(spread.y,.16*spread.x+.28*spread.z+parcel.y*.025,merge);
      float radius=length(vec2(path.x-5.3,path.z));
      angle=atan(path.z,path.x-5.3);
      float ripple=sin(angle*3.+radius*7.-clock*.12)*.035+sin(angle*7.-radius*11.+clock*.09)*.015;
      return path+spread+vec3(0.,ripple*merge,0.);
    }`;
  // Both the photosphere and its drifting grains follow the same tidal surface.
  const stellarSurface = `
    vec3 stellarPoint(vec3 p) {
      vec3 pull=normalize(vec3(1.,-.30,0.));
      vec3 direction=normalize(p);
      float facing=max(dot(direction,pull),0.);
      vec3 across=p-pull*dot(p,pull);
      // Keep a shallow tidal bulge; loose grains, not solid voxels, form the neck.
      p-=across*.12*pow(facing,4.);
      p+=pull*.10*pow(facing,3.);
      if(facing>.42) {
        // Broad, uneven folds strain toward the release area, not into a pointed neck.
        float strain=smoothstep(.42,.86,facing)*(1.-smoothstep(.96,1.,facing));
        float fold=sin(across.y*2.8+across.z*1.9+.65*sin(across.z*2.3-time*.12)+time*.10);
        float relief=strain*mix(.5,1.,smoothstep(-1.2,.7,across.y));
        p+=direction*fold*.16*relief;
        p+=(pull*(.08+.05*fold)-across*.035)*relief;
      }
      return p+vec3(-4.7,1.8,0.);
    }`;
  // A constant type lets the compiler remove other voxel families' animation and lighting.
  const vertex = (type, detached = false) => `#version 300 es
    precision highp float;
    layout(location=0) in vec3 position;
    layout(location=1) in vec3 normal;
    layout(location=2) in vec4 data;
    layout(location=3) in vec4 tint;
    layout(location=4) in vec4 positionPhase;
    layout(location=5) in vec4 velocityMode;
    layout(location=6) in vec4 recovery;
    uniform mat4 vp;
    uniform float time;
    uniform vec3 eye;
    uniform vec3 edgeColor;
    const bool ejecta=${detached};
    out vec3 vColor;
    mat3 turn(float a) {
      float c=cos(a), s=sin(a);
      return mat3(c,0.,-s, 0.,1.,0., s,0.,c);
    }
    vec3 disk(vec3 p) {
      return vec3(p.x,p.y+.28*p.z+.16*p.x,p.z)+vec3(5.3,-.45,0.);
    }
    ${streamPath}
    ${stellarSurface}
    void main() {
      vec3 p=data.xyz;
      float size=data.w;
      const float type=${type}.;
      float merge=0.;
      float egress=0.;
      vec3 emission=tint.rgb;
      mat3 rotation=mat3(1.);
      if(type<0.5) {
        // Kepler-inspired differential rotation, deliberately slow.
        float a=p.y - time * (0.065 + 0.16 / pow(p.x,1.5));
        float ripple=sin(a*3.+p.x*7.-time*.12)*.035+sin(a*7.-p.x*11.+time*.09)*.015;
        p=disk(vec3(cos(a)*p.x,p.z+ripple,sin(a)*p.x));
        rotation=turn(a);
      } else if(type<1.5) {
        rotation=turn(time*.045);
        p=rotation*p;
        vec3 pull=normalize(vec3(1.,-.30,0.));
        float facing=max(dot(normalize(p),pull),0.);
        egress=smoothstep(.75,.995,facing)*.35;
        // Open the facing cap into uneven grains rather than a hard, solid rim.
        size*=mix(1.,.18+.35*fract(tint.r*17.),smoothstep(.78,.995,facing));
        p=stellarPoint(p);
      } else if(type<2.5) {
        if((ejecta && velocityMode.w<.5) || (!ejecta && recovery.x<=0.)) {
          gl_Position=vec4(2.,2.,2.,1.); return;
        }
        if(ejecta && velocityMode.w>2.5) {
          // Disk-orbiting ejecta no longer use the stream path or its heating.
          p=positionPhase.xyz;
          float u=(sqrt(1.+24.*recovery.y)-1.)/4.;
          size*=.8+.2*u;
          vec3 local=p-vec3(5.3,-.45,0.);
          float radius=length(local.xz), heat=clamp(1.-(radius-.83)/1.4,0.,1.);
          emission=vec3(1.65,.25+heat*1.05,.04+heat*.8)*.95;
          merge=1.; egress=0.; rotation=turn(atan(local.z,local.x));
          size*=1.-smoothstep(.65,1.,recovery.z);
        } else {
          float u, angle;
          // In the detached program the unused return value (spread/ripple) is eliminated.
          vec3 path=streamPoint(data.xyz,ejecta ? recovery.y : positionPhase.w,time,u,merge,angle);
          // Heat belongs to each moving parcel; only its cooling follows the path.
          float parcelHeat=.18+.82*smoothstep(-.45,.55,sin(data.x*61.+data.z*1.7+sin(data.y*3.)));
          egress=(1.-smoothstep(.015,.30,u))*parcelHeat*.55;
          emission=mix(emission,edgeColor,merge);
          emission*=mix(.84+.16*sin(data.x*31.+p.z*2.),1.,merge);
          rotation=turn(angle*merge);
          p=ejecta ? positionPhase.xyz : path+(velocityMode.w<.5 ? positionPhase.xyz : vec3(0.));
          if(ejecta) merge=0.;
          else size*=recovery.x;
          size*=.8+.2*u;
        }
      } else if(type<3.5) {
        // Independent phases and broad origins avoid persistent lanes or emission rings.
        float travel=fract(data.x+time*positionPhase.x);
        float gather=pow(travel,1.65);
        float theta=mix(positionPhase.y,.06,gather);
        float azimuth=data.y+.14*sin(travel*5.+data.z)+.06*sin(travel*11.+data.y*3.);
        vec3 pull=normalize(vec3(1.,-.30,0.));
        vec3 tangent=vec3(-pull.y,pull.x,0.);
        vec3 radial=tangent*cos(azimuth)+vec3(0.,0.,sin(azimuth));
        vec3 direction=pull*cos(theta)+radial*sin(theta);
        float lift=smoothstep(.25,.85,travel);
        p=stellarPoint(direction*(2.65+positionPhase.z+lift*.055));
        // Stagger release and keep the destination moving downstream: a fixed
        // throat makes grains slow down and pile up into a bright triangular tip.
        float release=clamp((travel-(.44+.14*sin(data.z)))/(.56-.14*sin(data.z)),0.,1.);
        float u, streamMerge, angle;
        vec3 throat=streamPoint(vec3(data.x,sin(data.z)*.7,data.y),.015+release*.22,time,u,streamMerge,angle);
        p=mix(p,throat,smoothstep(0.,1.,release));
        size*=smoothstep(0.,.24,travel)*(1.-smoothstep(.82,1.,travel));
        size*=1.-release*.35;
        emission*=.85+.22*lift;
        egress=smoothstep(.65,1.,travel)*.15;
      } else if(type>4.5 && type<5.5) {
        float a=p.y+time*.085;
        float upper=sin(a)>0. ? 1. : .79;
        float bend=(sin(a*3.+p.x*13.)*.025+sin(a*7.-p.x*23.)*.015)*smoothstep(.8,1.1,p.x);
        float radius=p.x+bend;
        vec2 arc=vec2(cos(a)*radius,sin(a)*radius*upper);
        arc=mat2(.987,-.16,.16,.987)*arc;
        p=vec3(5.3+arc.x,-.45+arc.y*.925,-arc.y*.38);
        // Flatten the lensed image smoothly into the same rippled disk surface.
        vec3 local=p-vec3(5.3,-.45,0.);
        float diskRadius=length(local.xz);
        float diskAngle=atan(local.z,local.x);
        merge=1.-smoothstep(.10,.8,abs(local.y-.28*local.z-.16*local.x));
        // Fan each radial layer into its counterpart in the equatorial disk.
        float layer=clamp((data.x-.80)/.47,0.,1.);
        local.xz*=mix(1.,mix(.83,2.23,layer)/diskRadius,merge);
        diskRadius=length(local.xz);
        float ripple=sin(diskAngle*3.+diskRadius*7.-time*.12)*.035+sin(diskAngle*7.-diskRadius*11.+time*.09)*.015;
        float surface=.28*local.z+.16*local.x+ripple;
        local.y=mix(local.y,surface,merge);
        p=local+vec3(5.3,-.45,0.);
        float heat=clamp(1.-(diskRadius-.83)/1.4,0.,1.);
        vec3 diskEmission=vec3(1.65,.25+heat*1.05,.04+heat*.8)*.95;
        emission=mix(emission,diskEmission,merge);
        rotation=turn(mix(a,diskAngle,merge));
      }
      if(type>.5 && type<1.5 && egress>0.) {
        // Surface turbulence stays on the star, not in the stream's world space.
        vec3 q=(p-vec3(-1.7,.9,0.))*vec3(5.,7.,5.);
        q+=sin(q.zxy*.61+vec3(time*.17,-time*.13,time*.11))*1.3;
        float mottling=sin(q.x+sin(q.z*1.3))*sin(q.y+sin(q.x*.7));
        egress*=.12+.88*smoothstep(-.45,.55,mottling);
      }
      // Mirror three indexed faces into the octant facing the eye; never submit the other half.
      vec3 localEye=transpose(rotation)*(eye-p);
      vec3 sides=step(vec3(0.),localEye)*2.-1.;
      vec3 vWorld=p+rotation*(position*sides)*size;
      vec3 vNormal=rotation*(normal*sides);
      // The nozzle and freshly stripped plasma share a white-gold heat bloom.
      vColor=emission+vec3(1.4,1.3,.65)*egress;
      vec3 light=normalize(vec3(-4.7,1.8,0.)-vWorld);
      float diffuse=max(dot(vNormal,light),0.);
      float top=max(dot(vNormal,normalize(vec3(-.4,1.,.5))),0.);
      float shade=.25+diffuse*.55+top*.38;
      if(type>.5 && type<1.5) shade=.48+top*.65;
      // Plasma emits its own light; retain cube relief without stellar diffuse light.
      if(type>1.5 && type<3.5) shade=.9+top*.18;
      float diskShade=.72+diffuse*.35+top*.24;
      if(type<.5) shade=diskShade;
      if(type>3.5) shade=1.;
      if(type>5.5) shade=tint.w>5.5 ? .55+top*.45 : 1.;
      shade=mix(shade,diskShade,merge);
      shade=mix(shade,1.,egress);
      vColor*=shade;
      gl_Position=vp*vec4(vWorld,1.);
    }`;
  const fragment = `#version 300 es
    precision highp float;
    in vec3 vColor;
    out vec4 color;
    void main(){color=vec4(vColor,1.);}`;
  const simulationVertex = `#version 300 es
    precision highp float;
    layout(location=2) in vec4 data;
    layout(location=4) in vec4 positionPhase;
    layout(location=5) in vec4 velocityMode;
    layout(location=6) in vec4 recovery;
    uniform mat4 vp;
    uniform float time;
    uniform float dt;
    uniform vec2 viewport;
    uniform int strokeCount;
    uniform vec4 strokes[16];
    uniform vec3 strokeSpeeds[16];
    out vec4 nextPositionPhase;
    out vec4 nextVelocityMode;
    out vec4 nextRecovery;
    ${streamPath}
    void main() {
      float u, merge, angle;
      // Modes: attached, returning to disk, returning to star, orbiting on disk.
      float phase=positionPhase.w, mode=velocityMode.w;
      vec4 wake=recovery;
      vec3 base=streamPoint(data.xyz,phase,time-dt,u,merge,angle);
      vec3 offset=positionPhase.xyz, velocity=velocityMode.xyz;
      vec3 p=mode<.5 ? base+offset : offset;
      vec3 rowX=vec3(vp[0][0],vp[1][0],vp[2][0]);
      vec3 rowY=vec3(vp[0][1],vp[1][1],vp[2][1]);
      vec3 right=normalize(rowX), up=normalize(rowY);
      vec4 clip=vp*vec4(p,1.);
      vec2 screen=(clip.xy/clip.w*vec2(.5,-.5)+.5)*viewport;
      vec2 unitsPerPixel=2.*clip.w/(vec2(length(rowX),length(rowY))*viewport);
      float brush=clamp(min(viewport.x,viewport.y)*.045,14.,40.);
      for(int i=0;i<16;i++) {
        if(i>=strokeCount || mode>2.5 || (mode<.5 && wake.x<.5)) break;
        vec2 segment=strokes[i].zw-strokes[i].xy;
        float along=clamp(dot(screen-strokes[i].xy,segment)/max(dot(segment,segment),.001),0.,1.);
        float separation=length(screen-strokes[i].xy-segment*along)/brush;
        float influence=1.-smoothstep(0.,1.,separation);
        vec2 speed=strokeSpeeds[i].xy*unitsPerPixel;
        vec3 kick=(right*speed.x-up*speed.y)*min(strokeSpeeds[i].z*8.,.5);
        // Bound every kick as well as the resulting velocity, even for huge cursor jumps.
        kick*=min(1.,4.5/max(length(kick),.001))*influence;
        velocity+=kick;
        float threshold=1.6+fract(data.x*17.+data.z*3.1)*1.2;
        if(mode<.5 && length(velocity)>threshold) {
          vec4 starClip=vp*vec4(-4.7,1.8,0.,1.);
          vec2 starScreen=(starClip.xy/starClip.w*vec2(.5,-.5)+.5)*viewport;
          float captureRadius=2.65*length(rowY)/starClip.w*viewport.y*.5*4./3.;
          mode=length(screen-starScreen)<captureRadius ? 2. : 1.;
          wake.x=0.; wake.y=phase;
          vec3 nextBase=streamPoint(data.xyz,min(phase+dt*.065,.999999),time,u,merge,angle);
          velocity+=(nextBase-base)/max(dt,.001);
        }
      }
      if(mode<.5) {
        // Small disturbances are elastic: the curtain closes behind the pointer.
        velocity=(velocity-offset*30.*dt)*exp(-7.*dt);
        offset+=velocity*dt;
      } else if(mode>2.5) {
        // Once caught, join the disk's clockwise differential rotation and dissolve into it.
        vec2 local=p.xz-vec2(5.3,0.);
        float radius=length(local);
        float a=atan(local.y,local.x)-dt*(.065+.16/pow(radius,1.5));
        local=vec2(cos(a),sin(a))*radius;
        float ripple=sin(a*3.+radius*7.-time*.12)*.035+sin(a*7.-radius*11.+time*.09)*.015;
        offset=vec3(local.x+5.3,-.45+.16*local.x+.28*local.y+ripple,local.y);
        wake.z+=dt;
        if(wake.z>=1.) { mode=0.; offset=vec3(0.); }
      } else {
        vec2 local=p.xz-vec2(5.3,0.);
        float radius=length(local);
        vec2 radial=normalize(local);
        vec2 landing=radial*1.95;
        vec3 target=mode>1.5 ? vec3(-4.7,1.8,0.) : vec3(5.3+landing.x,-.45+.16*landing.x+.28*landing.y,landing.y);
        vec3 pull=target-p;
        velocity+=normalize(pull)*6.*dt;
        if(mode<1.5) velocity+=vec3(radial.y,.16*radial.y-.28*radial.x,-radial.x)*(1.-smoothstep(1.5,4.,radius))*1.8*dt;
        velocity*=exp(-(.65+.32*length(velocity))*dt);
        velocity*=min(1.,6./max(length(velocity),.001));
        // Turn outward momentum back in before reaching the edge of the viewport.
        vec2 ndc=clip.xy/clip.w;
        vec2 edge=smoothstep(vec2(.78),vec2(.94),abs(ndc));
        velocity-=(right*sign(ndc.x)*edge.x+up*sign(ndc.y)*edge.y)*12.*dt;
        p+=velocity*dt;
        clip=vp*vec4(p,1.);
        ndc=clip.xy/clip.w;
        // Test the bounds directly: tiny GPU rounding residuals are not edge hits.
        if(abs(ndc.x)>.95) {
          p-=right*(ndc.x-sign(ndc.x)*.95)*clip.w/length(rowX);
          velocity-=right*dot(velocity,right);
        }
        if(abs(ndc.y)>.95) {
          p-=up*(ndc.y-sign(ndc.y)*.95)*clip.w/length(rowY);
          velocity-=up*dot(velocity,up);
        }
        offset=p;
        local=p.xz-vec2(5.3,0.);
        radius=length(local);
        float plane=p.y-(-.45+.16*local.x+.28*local.y);
        if(mode<1.5 && radius>1.1 && radius<2.23 && abs(plane)<.18) {
          mode=3.; wake.z=0.; velocity=vec3(0.);
        } else if(mode>1.5 && length(target-p)<2.5) {
          mode=0.; offset=vec3(0.); velocity=vec3(0.);
        }
      }
      // Keep the gap moving downstream. Replenish only when this slot wraps inside the star.
      phase+=dt*.065;
      if(phase>=1.) { phase=fract(phase); wake.x=1.; }
      nextPositionPhase=vec4(offset,phase);
      nextVelocityMode=vec4(velocity,mode);
      nextRecovery=wake;
      gl_Position=vec4(0.);
    }`;
  const sphereVertex = `#version 300 es
    precision highp float;
    layout(location=0) in vec3 position;
    uniform mat4 vp;
    out vec3 world;
    void main(){world=position*.76+vec3(5.3,-.45,0.);gl_Position=vp*vec4(world,1.);}`;
  const sphereFragment = `#version 300 es
    precision highp float;
    in vec3 world;
    uniform vec3 eye;
    out vec4 color;
    void main(){
      float edge=pow(1.-max(dot(normalize(world-vec3(5.3,-.45,0.)),normalize(eye-world)),0.),12.);
      // Alpha masks bloom inside the void; it is not transparency.
      color=vec4(vec3(.001,.001,.002)+vec3(.06,.018,.004)*edge,0.);
    }`;
  const screenVertex = `#version 300 es
    precision highp float;
    out vec2 uv;
    void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,0.,1.);}`;
  const blurWeights = Array.from({ length: 19 }, (_, i) => Math.exp(-((i - 9) ** 2) / 24));
  const blurWeightSum = blurWeights.reduce((sum, weight) => sum + weight, 0);
  const blurFragment = extract => `#version 300 es
    precision highp float;
    in vec2 uv;
    uniform sampler2D image;
    uniform vec2 direction;
    out vec4 color;
    vec3 sampleLight(vec2 p) {
      vec3 c=texture(image,p).rgb;
      ${extract ? 'c*=smoothstep(.25,.85,max(c.r,max(c.g,c.b)));' : ''}
      return c;
    }
    void main(){
      const float weights[10]=float[10](${blurWeights.slice(9).map(w => (w / blurWeightSum).toFixed(10)).join(',')});
      vec3 total=sampleLight(uv)*weights[0];
      for(int i=1;i<=9;i++){
        vec2 offset=direction*float(i);
        total+=(sampleLight(uv+offset)+sampleLight(uv-offset))*weights[i];
      }
      color=vec4(total,1.);
    }`;
  const screenFragment = `#version 300 es
    precision highp float;
    in vec2 uv;
    uniform sampler2D image;
    uniform sampler2D glow;
    uniform vec3 star;
    uniform vec2 resolution;
    out vec4 color;
    void main(){
      vec4 base=texture(image,uv);
      vec3 bloom=texture(glow,uv).rgb*.9;
      vec3 c=base.rgb+bloom*mix(.045,1.,base.a);
      float r=length((uv-star.xy)*resolution)/star.z;
      float atmosphere=smoothstep(.96,1.04,r)*(.38*exp(-max(r-1.,0.)*7.)+.10*exp(-max(r-1.,0.)*2.8));
      c+=vec3(1.,.29,.035)*atmosphere;
      c=vec3(1.)-exp(-c*1.32);
      c=pow(c,vec3(.88));
      vec2 vd=(uv-.5)*1.2;
      float vignette=1.-.23*dot(vd,vd);
      color=vec4(c*vignette,1.);
    }`;

  function program(vs, fs, feedback) {
    const shaders = [vs, fs].map((source, i) => {
      const shader = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      return shader;
    });
    const p = gl.createProgram();
    shaders.forEach(s => gl.attachShader(p, s));
    if (feedback) gl.transformFeedbackVaryings(p, feedback, gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    shaders.forEach(s => gl.deleteShader(s));
    return p;
  }

  const loc = (p, name) => gl.getUniformLocation(p, name);
  function voxelProgram(type, detached = false) {
    const p = program(vertex(type, detached), fragment);
    return { program: p, ...Object.fromEntries(['vp', 'time', 'eye', 'edgeColor'].map(name => [name, loc(p, name)])) };
  }
  const diskVoxels = voxelProgram(0), starVoxels = voxelProgram(1), voxels = voxelProgram(2);
  const surfaceVoxels = voxelProgram(3);
  const lensedVoxels = voxelProgram(5), backdrop = voxelProgram(6), ejectaVoxels = voxelProgram(2, true);
  const simulation = program(simulationVertex, `#version 300 es
    precision mediump float;
    out vec4 color;
    void main(){color=vec4(0.);}`, ['nextPositionPhase', 'nextVelocityMode', 'nextRecovery']);
  const shadow = program(sphereVertex, sphereFragment);
  const blur = [true, false].map(extract => program(screenVertex, blurFragment(extract)));
  const composite = program(screenVertex, screenFragment);
  const simulationUniforms = Object.fromEntries(['vp', 'time', 'dt', 'viewport', 'strokeCount', 'strokes', 'strokeSpeeds'].map(name => [name, loc(simulation, name)]));
  const uniforms = { shadowVP: loc(shadow, 'vp'), eye: loc(shadow, 'eye'), direction: blur.map(p => loc(p, 'direction')), star: loc(composite, 'star'), resolution: loc(composite, 'resolution') };
  gl.useProgram(composite);
  gl.uniform1i(loc(composite, 'glow'), 1);

  // A seeded field keeps the composition stable across visits and resizes.
  let seed = 813;
  function random() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }
  const instances = [], stream = [], background = [];
  function voxel(x, y, z, size, r, g, b, type) {
    (type === 2 ? stream : type === 4 || type === 6 ? background : instances).push(x, y, z, size, r, g, b, type);
  }

  // Smooth spatial noise breaks up the emission without concentric stripes.
  function noise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const hash = (a, b) => { const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return n - Math.floor(n); };
    const fx = x - ix, fy = y - iy;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
    return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
  }

  function diskColor(heat, intensity) {
    return [intensity * 1.65, intensity * (.25 + heat * 1.05), intensity * (.04 + heat * .8)];
  }

  // The disk itself crosses the void; there is no separate foreground stripe.
  for (let i = 0; i < 24000; i++) {
    const radius = .83 + Math.pow(random(), .85) * 1.4;
    const angle = random() * Math.PI * 2;
    const heat = 1 - (radius - .83) / 1.4;
    const cloud = noise(Math.cos(angle) * radius * 3 + radius * 2, Math.sin(angle) * radius * 3);
    const size = .02 + random() * .025;
    const height = (random() - .5) * (.045 + cloud * .055);
    const intensity = (.55 + cloud * .85) * (.75 + random() * .35);
    voxel(radius, angle, height, size, ...diskColor(heat, intensity), 0);
  }
  const diskCount = instances.length / 8;
  // Match the mean emission of the disk at the overlapping stream endpoint.
  const mergeRadius = Math.hypot(-1.5, 1.5);
  const mergeCloud = noise(-1.5 * 3 + mergeRadius * 2, 1.5 * 3);
  for (const shader of [voxels, ejectaVoxels]) {
    gl.useProgram(shader.program);
    gl.uniform3fv(shader.edgeColor, diskColor(1 - (mergeRadius - .83) / 1.4, (.55 + mergeCloud * .85) * .925));
  }

  // The donor star dwarfs the hole, with a shallow tidal bulge beneath the funnel.
  const step = .132;
  for (let x = -20; x <= 20; x++) for (let y = -20; y <= 20; y++) for (let z = -20; z <= 20; z++) {
    const distance = Math.hypot(x, y, z);
    if (distance > 20.05 || distance < 18.7) continue;
    const heat = random();
    const patch = .5 + .5 * Math.sin(x * .31 + Math.sin(y * .42) * 2 + z * .24);
    voxel(x * step, y * step, z * step, step * (.90 + random() * .14),
      1.05 + heat * .5, .25 + heat * .28 + patch * .22, .018 + heat * .09, 1);
  }
  const starCount = instances.length / 8 - diskCount;
  for (let i = 0; i < 8400; i++) {
    const strand = i % 18;
    const lane = strand / 17 * 2 - 1 + (random() - .5) * .24;
    const phase = strand * .7 + (random() - .5) * .2;
    const heat = .4 + .2 * Math.sin(strand * 2.4) + random() * .2;
    voxel(random(), lane, phase, .020 + random() * .020, 1.2 + heat * .6, .4 + heat * .43, .07 + heat * .22, 2);
  }
  for (let i = 0; i < 520; i++) {
    const brightness = .08 + Math.pow(random(), 5) * .6;
    voxel((random() - .5) * 36, (random() - .5) * 23, -8 - random() * 12,
      .009 + random() * .024, brightness * .81, brightness * .86, brightness, 4);
  }
  // Layered lensed images above and below the void, not a solid torus.
  for (let i = 0; i < 10500; i++) {
    const radius = .80 + Math.pow(random(), 1.4) * .47;
    const angle = random() * Math.PI * 2;
    const heat = 1 - (radius - .80) / .47;
    const cloud = .55 + .65 * noise(Math.cos(angle) * radius * 7, Math.sin(angle) * radius * 7 + radius * 4);
    const fade = 1 - Math.pow(1 - heat, 3) * .7;
    voxel(radius, angle, 0, .018 + random() * .023,
      1.8 * cloud * fade, (.4 + heat * 1.1) * cloud * fade, (.07 + heat) * cloud * fade, 5);
  }

  // Distant galaxies are actual cube clusters, with warm cores and cool arms.
  function galaxy(cx, cy, cz, radius, tilt, squash) {
    const c = Math.cos(tilt), s = Math.sin(tilt);
    for (let i = 0; i < 2200; i++) {
      const core = i < 500;
      const r = (core ? Math.pow(random(), 1.5) * .28 : Math.sqrt(random())) * radius;
      const scatter = (random() + random() - 1) * (core ? 6 : .45 + r / radius * .7);
      const angle = Math.floor(random() * 3) * Math.PI * 2 / 3 + Math.log(1 + r / .25) * 2.1 + scatter;
      const x = Math.cos(angle) * r, y = Math.sin(angle) * r * squash;
      const u = x * c - y * s, v = x * s + y * c;
      const depth = (random() - .5) * (core ? .35 : .15);
      const light = (.55 + random() * .45) * (1 - r / radius * .55);
      voxel(cx + u, cy + v * .925, cz - v * .38 + depth, .045 + random() * .065,
        light * (core ? .20 : .065), light * (core ? .15 : .10), light * (core ? .095 : .14), 6);
    }
  }
  galaxy(-1.3, 5.5, -9, 1.9, -.6, .48);
  galaxy(-8, -3, -6, .8, .2, .35);
  galaxy(10, 3, -14, 1.1, 1.1, .6);

  // Irregular, low-emission voxel volumes leave the foreground uncluttered.
  for (const cloud of [
    { center: [-11, 3, -12], color: [.045, .10, .13], tilt: -.8, length: 4.8 },
    { center: [4, -5.8, -9], color: [.085, .035, .09], tilt: .4, length: 3.5 },
  ]) {
    for (let i = 0; i < 3800; i++) {
      const u = random() * 2 - 1, angle = random() * Math.PI * 2;
      const width = .45 + noise(u * 3 + 8, 2) * .9;
      const r = Math.sqrt(random()) * width;
      const x = u * cloud.length, y = Math.sin(u * 4) * .8 + Math.cos(angle) * r, z = Math.sin(u * 3) * .5 + Math.sin(angle) * r;
      const density = noise(x * .8 + z * .5, y * .9) * .65 + noise(x * 1.9, z * 1.7) * .35;
      if (density < .36) continue;
      const light = (1 - u * u) * (1 - r / width * .65) * density * 1.7;
      const rx = x * Math.cos(cloud.tilt) - y * Math.sin(cloud.tilt);
      const ry = x * Math.sin(cloud.tilt) + y * Math.cos(cloud.tilt);
      voxel(cloud.center[0] + Math.round(rx / .12) * .12, cloud.center[1] + Math.round(ry / .12) * .12, cloud.center[2] + Math.round(z / .12) * .12,
        .10 + random() * .10, ...cloud.color.map(c => c * light), 6);
    }
  }

  const lensedCount = instances.length / 8 - diskCount - starCount;
  // Static seeds only; surface advection runs in its specialized vertex shader.
  // Generate after the existing scene so its seeded composition stays unchanged.
  const surface = [], surfaceMotion = [];
  for (let i = 0; i < 3600; i++) {
    const phase = random(), azimuth = random() * Math.PI * 2;
    const origin = .55 + random() * 1.35;
    const patch = noise(azimuth * 1.7, origin * 3.1);
    const heat = random();
    surface.push(phase, azimuth, random() * Math.PI * 2, .025 + random() * .035,
      1.1 + heat * .35, .38 + heat * .23, .035 + heat * .08, 3);
    surfaceMotion.push(1 / (10 + random() * 9), origin, .015 + patch * .055, 0);
  }
  const cube = [], cubeIndices = [];
  const faces = [
    [[1,0,0], [[1,-1,-1],[1,1,-1],[1,1,1],[1,-1,1]]],
    [[0,1,0], [[-1,1,-1],[-1,1,1],[1,1,1],[1,1,-1]]],
    [[0,0,1], [[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]]],
  ];
  for (const [normal, corners] of faces) {
    const base = cube.length / 6;
    for (const corner of corners) cube.push(...corner.map(v => v * .5), ...normal);
    for (const i of [0,1,2,0,2,3]) cubeIndices.push(base + i);
  }

  function attribute(index, size, stride, offset, divisor = 0) {
    gl.enableVertexAttribArray(index);
    gl.vertexAttribPointer(index, size, gl.FLOAT, false, stride, offset);
    gl.vertexAttribDivisor(index, divisor);
  }
  function buffer(data) {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    return b;
  }
  const cubeBuffer = buffer(cube);
  const cubeIndexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cubeIndexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(cubeIndices), gl.STATIC_DRAW);
  function voxelVAO(dataBuffer, offset = 0) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cubeIndexBuffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, cubeBuffer);
    attribute(0, 3, 24, 0);
    attribute(1, 3, 24, 12);
    gl.bindBuffer(gl.ARRAY_BUFFER, dataBuffer);
    attribute(2, 4, 32, offset * 32, 1);
    attribute(3, 4, 32, offset * 32 + 16, 1);
    return vao;
  }
  const instanceBuffer = buffer(instances);
  const diskVAO = voxelVAO(instanceBuffer);
  const starVAO = voxelVAO(instanceBuffer, diskCount);
  const lensedVAO = voxelVAO(instanceBuffer, diskCount + starCount);
  const backgroundVAO = voxelVAO(buffer(background));
  const surfaceVAO = voxelVAO(buffer(surface));
  buffer(surfaceMotion);
  attribute(4, 4, 16, 0, 1);

  const streamBuffer = buffer(stream);
  // Position/phase, velocity/mode, then curtain visibility/ejection phase/disk age/padding.
  const initialState = new Float32Array(stream.length / 8 * 12);
  for (let i = 0; i < stream.length / 8; i++) {
    initialState[i * 12 + 3] = stream[i * 8];
    initialState[i * 12 + 8] = 1;
  }
  const streamStates = [0, 1].map(() => {
    const state = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, state);
    gl.bufferData(gl.ARRAY_BUFFER, initialState, gl.DYNAMIC_COPY);
    return state;
  });
  function streamVAO(state, instanced) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    if (instanced) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cubeIndexBuffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, cubeBuffer);
      attribute(0, 3, 24, 0);
      attribute(1, 3, 24, 12);
    }
    const divisor = instanced ? 1 : 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, streamBuffer);
    attribute(2, 4, 32, 0, divisor);
    attribute(3, 4, 32, 16, divisor);
    gl.bindBuffer(gl.ARRAY_BUFFER, state);
    attribute(4, 4, 48, 0, divisor);
    attribute(5, 4, 48, 16, divisor);
    attribute(6, 4, 48, 32, divisor);
    return vao;
  }
  const streamVAOs = streamStates.map(state => streamVAO(state, true));
  const simulationVAOs = streamStates.map(state => streamVAO(state, false));
  const feedback = gl.createTransformFeedback();
  let streamState = 0;
  let hasEjecta = false;

  const sphere = [], sphereIndices = [];
  function spherePoint(lat, lon) { return [Math.sin(lat) * Math.cos(lon), Math.cos(lat), Math.sin(lat) * Math.sin(lon)]; }
  for (let y = 0; y <= 48; y++) for (let x = 0; x <= 96; x++) {
    sphere.push(...spherePoint(y / 48 * Math.PI, x / 96 * Math.PI * 2));
  }
  for (let y = 0; y < 48; y++) for (let x = 0; x < 96; x++) {
    const a = y * 97 + x, b = a + 97;
    // Outward winding: cull this sphere's back faces, not the mirrored voxel faces.
    sphereIndices.push(a, b + 1, b, a, a + 1, b + 1);
  }
  const sphereVAO = gl.createVertexArray();
  gl.bindVertexArray(sphereVAO);
  const sphereIndexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sphereIndexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(sphereIndices), gl.STATIC_DRAW);
  buffer(sphere);
  attribute(0, 3, 12, 0);
  const screenVAO = gl.createVertexArray();

  const framebuffer = gl.createFramebuffer();
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const depth = gl.createRenderbuffer();
  const backgroundFramebuffer = gl.createFramebuffer();
  const backgroundTexture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, backgroundTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  let bgCacheValid = false;
  const previousVP = new Float32Array(16);
  const backgroundCopy = program(`#version 300 es
    precision highp float;
    out vec2 uv;
    void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,1.,1.);}`, `#version 300 es
    precision highp float;
    in vec2 uv;
    uniform sampler2D image;
    out vec4 color;
    void main(){color=vec4(texture(image,uv).rgb,1.);}`);
  const bloomTargets = [0, 1].map(() => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { texture, framebuffer: gl.createFramebuffer() };
  });
  let bloomWidth, bloomHeight;
  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5, 1920 / innerWidth);
    canvas.width = Math.round(innerWidth * ratio);
    canvas.height = Math.round(innerHeight * ratio);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, canvas.width, canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Incomplete scene framebuffer');
    gl.bindTexture(gl.TEXTURE_2D, backgroundTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, backgroundFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, backgroundTexture, 0);
    // Cache generation runs before the scene's depth clear, so both can share one depth buffer.
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Incomplete background framebuffer');
    bgCacheValid = false;
    previousVP.fill(0);
    bloomWidth = Math.max(1, Math.round(canvas.width / 4));
    bloomHeight = Math.max(1, Math.round(canvas.height / 4));
    for (const target of bloomTargets) {
      gl.bindTexture(gl.TEXTURE_2D, target.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, bloomWidth, bloomHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Incomplete bloom framebuffer');
    }
  }
  resize();
  window.addEventListener('resize', () => { resize(); requestFrame(); });

  function normalize(v) { const length = Math.hypot(...v); return v.map(x => x / length); }
  function cross(a,b) { return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]; }
  function viewProjection(eye, aspect) {
    const target = [-.1, .8, .15];
    const z = normalize(eye.map((v,i) => v - target[i]));
    const right = normalize(cross([0,1,0],z));
    const up = cross(z,right);
    // Level the star-to-hole axis in landscape, including during parallax.
    const landscapeRoll = Math.atan2(up[0] * 10 - up[1] * 2.25, right[0] * 10 - right[1] * 2.25);
    const portrait = Math.max(0, Math.min(1, (1 - aspect) / .5));
    const roll = landscapeRoll * (1 - portrait) + .72 * portrait;
    const x = right.map((v,i) => v * Math.cos(roll) + up[i] * Math.sin(roll));
    const y = up.map((v,i) => v * Math.cos(roll) - right[i] * Math.sin(roll));
    const dot = v => -v.reduce((sum,n,i) => sum+n*eye[i],0);
    const view = [x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,dot(x),dot(y),dot(z),1];
    const f = 1 / Math.tan(38 * Math.PI / 360), near=.1, far=100;
    const projection = [f/aspect,0,0,0,0,f,0,0,0,0,(far+near)/(near-far),-1,0,0,2*far*near/(near-far),0];
    const result = new Float32Array(16);
    for(let col=0;col<4;col++) for(let row=0;row<4;row++) for(let k=0;k<4;k++) result[col*4+row]+=projection[k*4+row]*view[col*4+k];
    return result;
  }

  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const staticBackground = document.querySelector('#static-background');
  let backgroundPreference = null;
  try {
    const saved = localStorage.getItem('static-background');
    if (saved === 'true' || saved === 'false') backgroundPreference = saved === 'true';
  } catch { /* Storage may be blocked; the control still works for this visit. */ }
  staticBackground.checked = backgroundPreference ?? motion.matches;
  let paused = staticBackground.checked, elapsed = 0, previous = null, frame = null;
  const pointer = [0,0], smoothPointer = [0,0];
  const strokes = [], strokeData = new Float32Array(16 * 4), strokeSpeeds = new Float32Array(16 * 3);
  let lastPointer = null;
  function clearStrokes() { lastPointer = null; strokes.length = 0; }
  function updateMotion(savePreference = false) {
    paused = staticBackground.checked;
    if (savePreference) {
      backgroundPreference = paused;
      try { localStorage.setItem('static-background', String(paused)); } catch { /* Keep the in-memory preference. */ }
    }
    previous = null;
    clearStrokes();
    if (paused) { cancelAnimationFrame(frame); frame = null; }
    else requestFrame();
  }
  staticBackground.addEventListener('change', () => updateMotion(true));
  function movePointer(event) {
    if (event.pointerType === 'touch' && !event.isPrimary) return;
    if (paused || document.hidden || event.target !== canvas) { clearStrokes(); return; }
    pointer[0] = event.clientX / innerWidth - .5;
    pointer[1] = event.clientY / innerHeight - .5;
    const sample = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    if (lastPointer) {
      const dt = (sample.time - lastPointer.time) / 1000;
      if (dt > 0 && dt < .2) {
        if (strokes.length === 16) strokes.pop();
        strokes.push({ from: lastPointer, to: sample, dt: Math.max(.008, dt) });
      }
    }
    lastPointer = sample;
  }
  window.addEventListener('pointermove', movePointer);
  canvas.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch' && !event.isPrimary) return;
    lastPointer = null;
    movePointer(event);
  });
  window.addEventListener('pointerup', event => {
    if (event.pointerType === 'touch' && event.isPrimary) { pointer.fill(0); lastPointer = null; }
  });
  // Preserve the final swept segment when a fast flick ends before the next frame.
  window.addEventListener('pointerout', event => { if (!event.relatedTarget) { pointer.fill(0); lastPointer = null; } });
  window.addEventListener('blur', clearStrokes);
  window.addEventListener('pointercancel', clearStrokes);
  window.addEventListener('resize', clearStrokes);
  window.addEventListener('keydown', event => {
    if (event.code === 'Space' && event.target === document.body) {
      event.preventDefault(); staticBackground.checked = !staticBackground.checked; updateMotion(true);
    }
  });
  motion.addEventListener('change', () => {
    if (backgroundPreference !== null) return;
    staticBackground.checked = motion.matches; updateMotion();
  });
  document.addEventListener('visibilitychange', () => {
    previous = null;
    clearStrokes();
    if (document.hidden) { cancelAnimationFrame(frame); frame = null; }
    else requestFrame();
  });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault(); cancelAnimationFrame(frame); frame = null;
  });
  canvas.addEventListener('webglcontextrestored', () => location.reload());

  function drawVoxels(shader, vao, count, vp, eye) {
    gl.useProgram(shader.program);
    gl.uniformMatrix4fv(shader.vp, false, vp);
    gl.uniform1f(shader.time, elapsed);
    gl.uniform3fv(shader.eye, eye);
    gl.bindVertexArray(vao);
    gl.drawElementsInstanced(gl.TRIANGLES, cubeIndices.length, gl.UNSIGNED_SHORT, 0, count);
  }

  function requestFrame() { if (frame === null && !document.hidden) frame = requestAnimationFrame(render); }
  function render(now) {
    frame = null;
    const animated = !paused;
    const dt = animated && previous !== null ? Math.min((now - previous) / 1000, .05) : 0;
    elapsed += dt;
    previous = now;
    if (animated) for (let i = 0; i < 2; i++) smoothPointer[i] += (pointer[i] - smoothPointer[i]) * .06;
    const aspect = canvas.width / canvas.height;
    const distance = Math.max(17.8, 24 / aspect);
    const eye = [-.1 + smoothPointer[0] * 2.4, .8 + distance * .38 + smoothPointer[1] * 1.6, .15 + distance * .925];
    const vp = viewProjection(eye, aspect);
    if (dt > 0) {
      if (strokes.length > 0) hasEjecta = true;
      for (let i = 0; i < strokes.length; i++) {
        const { from, to, dt } = strokes[i];
        strokeData.set([from.x, from.y, to.x, to.y], i * 4);
        strokeSpeeds.set([(to.x - from.x) / dt, (to.y - from.y) / dt, dt], i * 3);
      }
      gl.useProgram(simulation);
      gl.uniformMatrix4fv(simulationUniforms.vp, false, vp);
      gl.uniform1f(simulationUniforms.time, elapsed);
      gl.uniform1f(simulationUniforms.dt, dt);
      gl.uniform2f(simulationUniforms.viewport, innerWidth, innerHeight);
      gl.uniform1i(simulationUniforms.strokeCount, strokes.length);
      gl.uniform4fv(simulationUniforms.strokes, strokeData);
      gl.uniform3fv(simulationUniforms.strokeSpeeds, strokeSpeeds);
      gl.bindVertexArray(simulationVAOs[streamState]);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, streamStates[1 - streamState]);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, stream.length / 8);
      gl.endTransformFeedback();
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      streamState = 1 - streamState;
      strokes.length = 0;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(.0015, .0018, .0035, 1);
    const sameView = vp.every((value, i) => value === previousVP[i]);
    previousVP.set(vp);
    if (!sameView) bgCacheValid = false;
    if (sameView && !bgCacheValid) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, backgroundFramebuffer);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      drawVoxels(backdrop, backgroundVAO, background.length / 8, vp, eye);
      bgCacheValid = true;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(shadow);
    gl.uniformMatrix4fv(uniforms.shadowVP, false, vp);
    gl.uniform3fv(uniforms.eye, eye);
    gl.bindVertexArray(sphereVAO);
    gl.enable(gl.CULL_FACE);
    gl.drawElements(gl.TRIANGLES, sphereIndices.length, gl.UNSIGNED_SHORT, 0);
    gl.disable(gl.CULL_FACE);
    drawVoxels(diskVoxels, diskVAO, diskCount, vp, eye);
    drawVoxels(starVoxels, starVAO, starCount, vp, eye);
    drawVoxels(surfaceVoxels, surfaceVAO, surface.length / 8, vp, eye);
    drawVoxels(lensedVoxels, lensedVAO, lensedCount, vp, eye);
    drawVoxels(voxels, streamVAOs[streamState], stream.length / 8, vp, eye);
    // Before any stroke every ejecta instance is rejected; do not submit the draw at all.
    if (hasEjecta) drawVoxels(ejectaVoxels, streamVAOs[streamState], stream.length / 8, vp, eye);
    if (sameView && bgCacheValid) {
      // Sky is behind all foreground geometry. Fill only untouched depth, without a depth blit.
      gl.depthFunc(gl.EQUAL);
      gl.depthMask(false);
      gl.useProgram(backgroundCopy);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, backgroundTexture);
      gl.bindVertexArray(screenVAO);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
    } else {
      drawVoxels(backdrop, backgroundVAO, background.length / 8, vp, eye);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(screenVAO);
    // Separable, quarter-resolution bloom avoids noisy sampling halos.
    gl.activeTexture(gl.TEXTURE0);
    gl.viewport(0, 0, bloomWidth, bloomHeight);
    for (let i = 0; i < 2; i++) {
      gl.useProgram(blur[i]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomTargets[i].framebuffer);
      gl.bindTexture(gl.TEXTURE_2D, i === 0 ? texture : bloomTargets[0].texture);
      gl.uniform2f(uniforms.direction[i], i === 0 ? 1.5 / bloomWidth : 0, i === 1 ? 1.5 / bloomHeight : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(composite);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloomTargets[1].texture);
    const starCenter = [-4.7, 1.8, 0., 1.];
    const clip = [0, 0, 0, 0].map((_, row) => starCenter.reduce((sum, v, col) => sum + vp[col * 4 + row] * v, 0));
    gl.uniform3f(uniforms.star, clip[0] / clip[3] * .5 + .5, clip[1] / clip[3] * .5 + .5, 2.65 / Math.tan(38 * Math.PI / 360) / clip[3] * canvas.height * .5);
    gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (animated) requestFrame();
  }
  requestFrame();
}
