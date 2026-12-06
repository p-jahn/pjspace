// Native WebGL 2 voxel scenes. Shared controls and rendering lifecycle follow below.
function createSpaceScene({ gl, canvas, program, buffer, attribute, cubeBuffer, cubeIndexBuffer, cubeIndices, multiply }) {
  // Rendering and simulation use the same path so strokes hit the visible stream.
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
    uniform float viewportHeight;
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
      if(type>5.5 && tint.w<4.5) {
        // Keep distant stars at least 1.25 screen pixels wide, without inflating nebulae.
        float depth=(vp*vec4(p,1.)).w;
        float projection=length(vec3(vp[0][1],vp[1][1],vp[2][1]));
        size=max(size,2.5*depth/(projection*viewportHeight));
      }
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
  const blurFragment = (extract) => `#version 300 es
    precision highp float;
    in vec2 uv;
    uniform sampler2D image;
    uniform vec2 direction;
    out vec4 color;
    vec3 sampleLight(vec2 p) {
      vec3 c=texture(image,p).rgb;
      ${extract ? "c*=smoothstep(.25,.85,max(c.r,max(c.g,c.b)));" : ""}
      return c;
    }
    void main(){
      const float weights[10]=float[10](${blurWeights.slice(9).map((w) => (w / blurWeightSum).toFixed(10)).join(",")});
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
  const loc = (p, name) => gl.getUniformLocation(p, name);
  function voxelProgram(type, detached = false) {
    const p = program(vertex(type, detached), fragment);
    return { program: p, ...Object.fromEntries(["vp", "time", "eye", "edgeColor", "viewportHeight"].map((name) => [name, loc(p, name)])) };
  }
  const diskVoxels = voxelProgram(0), starVoxels = voxelProgram(1), voxels = voxelProgram(2);
  const surfaceVoxels = voxelProgram(3);
  const lensedVoxels = voxelProgram(5), backdrop = voxelProgram(6), ejectaVoxels = voxelProgram(2, true);
  const simulation = program(simulationVertex, `#version 300 es
    precision mediump float;
    out vec4 color;
    void main(){color=vec4(0.);}`, ["nextPositionPhase", "nextVelocityMode", "nextRecovery"]);
  const shadow = program(sphereVertex, sphereFragment);
  const blur = [true, false].map((extract) => program(screenVertex, blurFragment(extract)));
  const composite = program(screenVertex, screenFragment);
  const simulationUniforms = Object.fromEntries(["vp", "time", "dt", "viewport", "strokeCount", "strokes", "strokeSpeeds"].map((name) => [name, loc(simulation, name)]));
  const uniforms = { shadowVP: loc(shadow, "vp"), eye: loc(shadow, "eye"), direction: blur.map((p) => loc(p, "direction")), star: loc(composite, "star"), resolution: loc(composite, "resolution") };
  gl.useProgram(composite);
  gl.uniform1i(loc(composite, "glow"), 1);
  let seed = 813;
  function random() {
    seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
    return seed / 4294967296;
  }
  const instances = [], stream = [], background = [];
  function voxel(x, y, z, size, r, g, b, type) {
    (type === 2 ? stream : type === 4 || type === 6 ? background : instances).push(x, y, z, size, r, g, b, type);
  }
  function noise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const hash = (a, b) => {
      const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
      return n - Math.floor(n);
    };
    const fx = x - ix, fy = y - iy;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
    return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
  }
  function diskColor(heat, intensity) {
    return [intensity * 1.65, intensity * (0.25 + heat * 1.05), intensity * (0.04 + heat * 0.8)];
  }
  for (let i = 0;i < 24000; i++) {
    const radius = 0.83 + Math.pow(random(), 0.85) * 1.4;
    const angle = random() * Math.PI * 2;
    const heat = 1 - (radius - 0.83) / 1.4;
    const cloud = noise(Math.cos(angle) * radius * 3 + radius * 2, Math.sin(angle) * radius * 3);
    const size = 0.02 + random() * 0.025;
    const height = (random() - 0.5) * (0.045 + cloud * 0.055);
    const intensity = (0.55 + cloud * 0.85) * (0.75 + random() * 0.35);
    voxel(radius, angle, height, size, ...diskColor(heat, intensity), 0);
  }
  const diskCount = instances.length / 8;
  const mergeRadius = Math.hypot(-1.5, 1.5);
  const mergeCloud = noise(-1.5 * 3 + mergeRadius * 2, 1.5 * 3);
  for (const shader of [voxels, ejectaVoxels]) {
    gl.useProgram(shader.program);
    gl.uniform3fv(shader.edgeColor, diskColor(1 - (mergeRadius - 0.83) / 1.4, (0.55 + mergeCloud * 0.85) * 0.925));
  }
  const step = 0.132;
  for (let x = -20;x <= 20; x++)
    for (let y = -20;y <= 20; y++)
      for (let z = -20;z <= 20; z++) {
        const distance = Math.hypot(x, y, z);
        if (distance > 20.05 || distance < 18.7)
          continue;
        const heat = random();
        const patch = 0.5 + 0.5 * Math.sin(x * 0.31 + Math.sin(y * 0.42) * 2 + z * 0.24);
        voxel(x * step, y * step, z * step, step * (0.9 + random() * 0.14), 1.05 + heat * 0.5, 0.25 + heat * 0.28 + patch * 0.22, 0.018 + heat * 0.09, 1);
      }
  const starCount = instances.length / 8 - diskCount;
  for (let i = 0;i < 8400; i++) {
    const strand = i % 18;
    const lane = strand / 17 * 2 - 1 + (random() - 0.5) * 0.24;
    const phase = strand * 0.7 + (random() - 0.5) * 0.2;
    const heat = 0.4 + 0.2 * Math.sin(strand * 2.4) + random() * 0.2;
    voxel(random(), lane, phase, 0.02 + random() * 0.02, 1.2 + heat * 0.6, 0.4 + heat * 0.43, 0.07 + heat * 0.22, 2);
  }
  for (let i = 0;i < 520; i++) {
    const brightness = 0.08 + Math.pow(random(), 5) * 0.6;
    voxel((random() - 0.5) * 36, (random() - 0.5) * 23, -8 - random() * 12, 0.009 + random() * 0.024, brightness * 0.81, brightness * 0.86, brightness, 4);
  }
  for (let i = 0;i < 10500; i++) {
    const radius = 0.8 + Math.pow(random(), 1.4) * 0.47;
    const angle = random() * Math.PI * 2;
    const heat = 1 - (radius - 0.8) / 0.47;
    const cloud = 0.55 + 0.65 * noise(Math.cos(angle) * radius * 7, Math.sin(angle) * radius * 7 + radius * 4);
    const fade = 1 - Math.pow(1 - heat, 3) * 0.7;
    voxel(radius, angle, 0, 0.018 + random() * 0.023, 1.8 * cloud * fade, (0.4 + heat * 1.1) * cloud * fade, (0.07 + heat) * cloud * fade, 5);
  }
  function galaxy(cx, cy, cz, radius, tilt, squash) {
    const c = Math.cos(tilt), s = Math.sin(tilt);
    for (let i = 0;i < 2200; i++) {
      const core = i < 500;
      const r = (core ? Math.pow(random(), 1.5) * 0.28 : Math.sqrt(random())) * radius;
      const scatter = (random() + random() - 1) * (core ? 6 : 0.45 + r / radius * 0.7);
      const angle = Math.floor(random() * 3) * Math.PI * 2 / 3 + Math.log(1 + r / 0.25) * 2.1 + scatter;
      const x = Math.cos(angle) * r, y = Math.sin(angle) * r * squash;
      const u = x * c - y * s, v = x * s + y * c;
      const depth = (random() - 0.5) * (core ? 0.35 : 0.15);
      const light = (0.55 + random() * 0.45) * (1 - r / radius * 0.55);
      voxel(cx + u, cy + v * 0.925, cz - v * 0.38 + depth, 0.045 + random() * 0.065, light * (core ? 0.2 : 0.065), light * (core ? 0.15 : 0.1), light * (core ? 0.095 : 0.14), 6);
    }
  }
  galaxy(-1.3, 5.5, -9, 1.9, -0.6, 0.48);
  galaxy(-8, -3, -6, 0.8, 0.2, 0.35);
  galaxy(10, 3, -14, 1.1, 1.1, 0.6);
  for (const cloud of [
    { center: [-11, 3, -12], color: [0.045, 0.1, 0.13], tilt: -0.8, length: 4.8 },
    { center: [4, -5.8, -9], color: [0.085, 0.035, 0.09], tilt: 0.4, length: 3.5 }
  ]) {
    for (let i = 0;i < 3800; i++) {
      const u = random() * 2 - 1, angle = random() * Math.PI * 2;
      const width = 0.45 + noise(u * 3 + 8, 2) * 0.9;
      const r = Math.sqrt(random()) * width;
      const x = u * cloud.length, y = Math.sin(u * 4) * 0.8 + Math.cos(angle) * r, z = Math.sin(u * 3) * 0.5 + Math.sin(angle) * r;
      const density = noise(x * 0.8 + z * 0.5, y * 0.9) * 0.65 + noise(x * 1.9, z * 1.7) * 0.35;
      if (density < 0.36)
        continue;
      const light = (1 - u * u) * (1 - r / width * 0.65) * density * 1.7;
      const rx = x * Math.cos(cloud.tilt) - y * Math.sin(cloud.tilt);
      const ry = x * Math.sin(cloud.tilt) + y * Math.cos(cloud.tilt);
      voxel(cloud.center[0] + Math.round(rx / 0.12) * 0.12, cloud.center[1] + Math.round(ry / 0.12) * 0.12, cloud.center[2] + Math.round(z / 0.12) * 0.12, 0.1 + random() * 0.1, ...cloud.color.map((c) => c * light), 6);
    }
  }
  const lensedCount = instances.length / 8 - diskCount - starCount;
  const surface = [], surfaceMotion = [];
  for (let i = 0;i < 3600; i++) {
    const phase = random(), azimuth = random() * Math.PI * 2;
    const origin = 0.55 + random() * 1.35;
    const patch = noise(azimuth * 1.7, origin * 3.1);
    const heat = random();
    surface.push(phase, azimuth, random() * Math.PI * 2, 0.025 + random() * 0.035, 1.1 + heat * 0.35, 0.38 + heat * 0.23, 0.035 + heat * 0.08, 3);
    surfaceMotion.push(1 / (10 + random() * 9), origin, 0.015 + patch * 0.055, 0);
  }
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
  const initialState = new Float32Array(stream.length / 8 * 12);
  for (let i = 0;i < stream.length / 8; i++) {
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
  const streamVAOs = streamStates.map((state) => streamVAO(state, true));
  const simulationVAOs = streamStates.map((state) => streamVAO(state, false));
  const feedback = gl.createTransformFeedback();
  let streamState = 0;
  let hasEjecta = false;
  const sphere = [], sphereIndices = [];
  function spherePoint(lat, lon) {
    return [Math.sin(lat) * Math.cos(lon), Math.cos(lat), Math.sin(lat) * Math.sin(lon)];
  }
  for (let y = 0;y <= 48; y++)
    for (let x = 0;x <= 96; x++) {
      sphere.push(...spherePoint(y / 48 * Math.PI, x / 96 * Math.PI * 2));
    }
  for (let y = 0;y < 48; y++)
    for (let x = 0;x < 96; x++) {
      const a = y * 97 + x, b = a + 97;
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
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, canvas.width, canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw new Error("Incomplete scene framebuffer");
    gl.bindTexture(gl.TEXTURE_2D, backgroundTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, backgroundFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, backgroundTexture, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw new Error("Incomplete background framebuffer");
    bgCacheValid = false;
    previousVP.fill(0);
    bloomWidth = Math.max(1, Math.round(canvas.width / 4));
    bloomHeight = Math.max(1, Math.round(canvas.height / 4));
    for (const target of bloomTargets) {
      gl.bindTexture(gl.TEXTURE_2D, target.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, bloomWidth, bloomHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw new Error("Incomplete bloom framebuffer");
    }
  }
  function normalize(v) {
    const length = Math.hypot(...v);
    return v.map((x) => x / length);
  }
  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function viewProjection(eye, aspect) {
    const target = [-0.1, 0.8, 0.15];
    const z = normalize(eye.map((v, i) => v - target[i]));
    const right = normalize(cross([0, 1, 0], z));
    const up = cross(z, right);
    const landscapeRoll = Math.atan2(up[0] * 10 - up[1] * 2.25, right[0] * 10 - right[1] * 2.25);
    const portrait = Math.max(0, Math.min(1, (1 - aspect) / 0.5));
    const roll = landscapeRoll * (1 - portrait) + 0.72 * portrait;
    const x = right.map((v, i) => v * Math.cos(roll) + up[i] * Math.sin(roll));
    const y = up.map((v, i) => v * Math.cos(roll) - right[i] * Math.sin(roll));
    const dot = (v) => -v.reduce((sum, n, i) => sum + n * eye[i], 0);
    const view = [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, dot(x), dot(y), dot(z), 1];
    const f = 1 / Math.tan(38 * Math.PI / 360), near = 0.1, far = 100;
    const projection = [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
    return multiply(projection, view);
  }
  let elapsed = 0;
  const pointer = [0, 0], smoothPointer = [0, 0];
  const strokes = [], strokeData = new Float32Array(16 * 4), strokeSpeeds = new Float32Array(16 * 3);
  let lastPointer = null;
  function clearStrokes() {
    lastPointer = null;
    strokes.length = 0;
  }
  function movePointer(event) {
    pointer[0] = event.clientX / innerWidth - 0.5;
    pointer[1] = event.clientY / innerHeight - 0.5;
    const sample = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    if (lastPointer) {
      const dt = (sample.time - lastPointer.time) / 1000;
      if (dt > 0 && dt < 0.2) {
        if (strokes.length === 16)
          strokes.pop();
        strokes.push({ from: lastPointer, to: sample, dt: Math.max(0.008, dt) });
      }
    }
    lastPointer = sample;
  }
  function startPointer(event) {
    lastPointer = null;
    movePointer(event);
  }
  function endPointer(event) {
    if (event.pointerType === "touch")
      leavePointer();
  }
  function leavePointer() {
    pointer.fill(0);
    lastPointer = null;
  }
  function drawVoxels(shader, vao, count, vp, eye) {
    gl.useProgram(shader.program);
    gl.uniformMatrix4fv(shader.vp, false, vp);
    gl.uniform1f(shader.time, elapsed);
    gl.uniform3fv(shader.eye, eye);
    gl.uniform1f(shader.viewportHeight, Math.min(canvas.height, canvas.clientHeight));
    gl.bindVertexArray(vao);
    gl.drawElementsInstanced(gl.TRIANGLES, cubeIndices.length, gl.UNSIGNED_SHORT, 0, count);
  }
  function render(dt, animated) {
    dt = Math.min(dt, 0.05);
    elapsed += dt;
    if (animated)
      for (let i = 0;i < 2; i++)
        smoothPointer[i] += (pointer[i] - smoothPointer[i]) * 0.06;
    const aspect = canvas.width / canvas.height;
    const distance = Math.max(17.8, 24 / aspect);
    const eye = [-0.1 + smoothPointer[0] * 2.4, 0.8 + distance * 0.38 + smoothPointer[1] * 1.6, 0.15 + distance * 0.925];
    const vp = viewProjection(eye, aspect);
    if (dt > 0) {
      if (strokes.length > 0)
        hasEjecta = true;
      for (let i = 0;i < strokes.length; i++) {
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
    gl.clearColor(0.0015, 0.0018, 0.0035, 1);
    const sameView = vp.every((value, i) => value === previousVP[i]);
    previousVP.set(vp);
    if (!sameView)
      bgCacheValid = false;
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
    if (hasEjecta)
      drawVoxels(ejectaVoxels, streamVAOs[streamState], stream.length / 8, vp, eye);
    if (sameView && bgCacheValid) {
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
    gl.activeTexture(gl.TEXTURE0);
    gl.viewport(0, 0, bloomWidth, bloomHeight);
    for (let i = 0;i < 2; i++) {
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
    const starCenter = [-4.7, 1.8, 0, 1];
    const clip = [0, 0, 0, 0].map((_, row) => starCenter.reduce((sum, v, col) => sum + vp[col * 4 + row] * v, 0));
    gl.uniform3f(uniforms.star, clip[0] / clip[3] * 0.5 + 0.5, clip[1] / clip[3] * 0.5 + 0.5, 2.65 / Math.tan(38 * Math.PI / 360) / clip[3] * canvas.height * 0.5);
    gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  return {
    resize,
    render,
    pointerdown: startPointer,
    pointermove: movePointer,
    pointerup: endPointer,
    pointerleave: leavePointer,
    resetPointer: clearStrokes
  };
}

// The beach caches static color/depth and evaluates waves once per water column.
function createBeachScene({ gl, canvas, program, buffer, attribute, cubeBuffer, cubeIndexBuffer: indexBuffer, cubeIndices: indices, multiply }) {
  const lighting = `
    float hash(vec2 p) { return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
    vec3 shade() {
      vec3 moonLight=eye+(moonPosition+vec3(20.,28.,0.)-eye)*2.9;
      vec3 towardMoon=normalize(moonLight-world);
      float moonVisible=smoothstep(-52.,-8.,moonPosition.y);
      float light=max(dot(face,towardMoon),0.)*moonVisible;
      float ambient=.11+.25*moonVisibility;
      vec3 c=albedo*(.16+max(face.y,0.)*.28+light*.58);
      if(kind==0.) {
        float wet=1.-smoothstep(.1,.65,center.y);
        c*=mix(1.,.48,wet);
        c+=albedo*.12*max(face.z,0.);
        float pathX=eye.x+(world.z-eye.z)*(moonLight.x-eye.x)/(moonLight.z-eye.z);
        float path=exp(-pow((world.x-pathX)/2.3,2.));
        c+=vec3(.026,.038,.052)*path*wet*max(face.y,0.)*moonVisible;
        // A soft foreground band shares the sky bounce without a large exposure swing.
        c*=mix(1.,.70+ambient,smoothstep(-.5,3.5,center.z));
      }
      if(kind==1.) {
        float distance=eye.z-world.z;
        float pathX=eye.x+(center.z-eye.z)*(moonLight.x-eye.x)/(moonLight.z-eye.z);
        float path=exp(-pow((center.x-pathX)/(.9+distance*.038),2.));
        float viewElevation=normalize(eye-world).y;
        path*=moonVisible*(.18+.82*exp(-pow((viewElevation-towardMoon.y)/.14,2.)));
        float grain=.55+.45*hash(center.xz);
        float top=max(face.y,0.);
        c=albedo*(.16+.27*top+.12*light);
        float glint=smoothstep(.15,.55,center.y)*grain;
        c+=vec3(.23,.29,.34)*path*(.08+glint)*(.12+.88*top);
        c+=vec3(.006,.002,.010)*smoothstep(0.,100.,world.x)*exp(-distance*.002);
        c=mix(c,vec3(.009,.019,.032),1.-exp(-distance*.002));
        c+=vec3(.045,.060,.075)*exp(-pow((distance-1800.)/140.,2.))*(.20+.80*path);
        c*=1.25;
      }
      if(kind==2.) {
        // A few ragged patches on upward faces, anchored before responsive framing.
        vec2 ground=vec2(abs(center.x)/framing,center.z);
        float right=step(0.,center.x);
        float patches=max(1.-length((ground-vec2(12.6+right*.9,-4.4+right*.7))/vec2(1.4,.95)),
          1.-length((ground-vec2(17.2+right*.8,.8+right*1.3))/vec2(1.8,1.2)));
        float grass=smoothstep(.05,.28,patches+(hash(floor(ground/.36))-.5)*.24)
          *step(.5,face.y)*smoothstep(.2,.7,center.y);
        vec3 stone=mix(albedo,vec3(.11,.16,.065)*(.8+.4*hash(ground)),grass);
        float diffuse=max(dot(face,towardMoon),0.);
        // Reflected moonlight scatters up from the beach, fading with world height.
        float beachBounce=exp(-max(world.y,0.)*.22);
        // Soften the lighting increase above the resting moon's visibility.
        float cliffVisibility=moonVisibility-.30*max(moonVisibility-.40,0.);
        c=stone*(.11+.08*max(face.y,0.)+cliffVisibility*(beachBounce*(.25+.24*max(face.y,0.))+.58*diffuse));
        c*=1.30*(.60+.40*smoothstep(-9.,-4.,world.z));
      }
      if(kind==3.) {
        vec3 n=normalize((center-moonPosition)/vec3(1.,1.,.22));
        float sun=max(dot(n,normalize(vec3(1.,.04,.015))),0.);
        c=albedo*pow(sun,.52)*.68*(.92+.08*max(face.z,0.));
        c=mix(vec3(.018,.031,.050),c,smoothstep(0.,.08,sun));
      }
      if(kind==4.) c=albedo*(.55+.45*max(face.y,0.));
      if(kind==5.) {
        vec4 screen=vp*vec4(center,1.), horizon=vp*vec4(0.,0.,-1800.,1.);
        vec2 uv=screen.xy/screen.w*.5+.5;
        float altitude=max(0.,uv.y-(horizon.y/horizon.w*.5+.5));
        c=albedo*smoothstep(.02,.65,altitude+(1.-uv.x)*.28);
      }
      if(kind==6.) c=albedo*(.45+.55*max(face.y,0.));
      return c;
    }`;
  const vertex = (type, simulation = false) => `#version 300 es
    precision highp float;
    layout(location=0) in vec3 position;
    layout(location=1) in vec3 normal;
    layout(location=2) in vec4 data;
    layout(location=3) in vec4 tint;
    layout(location=4) in vec3 scale;
    layout(location=5) in vec3 contact;
    layout(location=6) in vec4 waterShapeIn;
    layout(location=7) in vec3 waterSurfaceIn;
    layout(location=8) in vec3 waterTopIn;
    layout(location=9) in vec3 waterSideIn;
    layout(location=10) in vec3 waterFrontIn;
    uniform mat4 vp;
    uniform vec3 eye;
    uniform float time;
    uniform vec3 moonPosition;
    uniform float moonVisibility;
    uniform float framing;
    uniform float viewportHeight;
    uniform highp sampler2D obstacles;
    out vec3 world;
    out vec3 face;
    out vec3 local;
    out vec3 albedo;
    out vec3 litColor;
    flat out vec3 center;
    const float kind=${type}.;
    const bool simulate=${simulation};
    out vec4 waterShape;
    out vec3 waterSurface;
    out vec3 waterTop;
    out vec3 waterSide;
    out vec3 waterFront;
    flat out float foam;
    flat out float coast;
    ${lighting}
    float swell(vec2 p) {
      return sin(p.y*.58-time*.48+.55*sin(p.x*.18)+.20*sin(p.x*.57))*.60
        +sin(p.y*1.47-time*.98+p.x*.11)*.16
        +sin(p.x*2.1+p.y*2.4-time*.63)*.12;
    }
    vec3 obstacle(vec2 p) {
      ivec2 cell=ivec2(floor((p-vec2(-36.,-40.))/.12));
      if(any(lessThan(cell,ivec2(0)))||any(greaterThanEqual(cell,textureSize(obstacles,0)))) return vec3(-100.,0.,100.);
      return texelFetch(obstacles,cell,0).rgb;
    }
    float waveFront(float x,float delay) {
      return -9.+15.*fract(time*.10-delay/15.+.055*sin(x*.23)+.018*sin(x*.7));
    }
    float breaking(float front) {
      return smoothstep(-6.,-3.,front)*(1.-smoothstep(-2.,0.,front));
    }
    void main() {
      vec3 p=data.xyz;
      vec3 dimensions=scale;
      foam=0.;
      coast=0.;
      bool visible=true;
      if(kind==1.&&simulate) {
        // Static bed contacts are resolved once on resize, not for every cube vertex.
        vec3 rock=contact;
        float rockTop=rock.x;
        float sand=p.y, ground=max(sand,rockTop);
        float shore=p.z-(-3.5+sin(p.x*.16)*1.3+sin(p.x*.47)*.45);
        coast=smoothstep(-5.,-2.,shore);
        float front=waveFront(p.x,rock.y);
        float collapse=smoothstep(-3.,-1.,front);
        float curl=breaking(front);
        // A long back and a steep shoreward face lead into an overturning lip.
        float width=shore<front ? 1.6 : .32+collapse;
        float ridge=exp(-pow((shore-front)/width,2.));
        float offshore=1.-smoothstep(-12.,-3.,shore);
        float ragged=1.+.20*sin(p.x*4.1+p.z*3.4-time*.8);
        float h=swell(p.xz+vec2(0.,rock.y))*mix(.15,1.,offshore)*(1.-coast)
          +ridge*(.18+.40*curl)*ragged*(1.-collapse)*smoothstep(-9.,-7.5,front);
        float quantum=mix(.07,.24,offshore);
        float level=h/quantum;
        // Meet the sloping bed at the beach instead of leaving sea-level pools on it.
        float top=mix(0.,sand,coast)+(floor(level)+smoothstep(.2,.8,fract(level)))*quantum;
        // The collapsed wave spreads a thin foamy wash, then draws it back down.
        float washPhase=clamp((front+2.)/8.,0.,1.);
        float runup=-2.+5.*sin(washPhase*3.141593);
        float wash=smoothstep(-3.,-1.,front)*(1.-smoothstep(4.5,6.,front));
        // Wash spends part of its reach travelling around rock edges.
        float washShore=shore+rock.y;
        float wet=(1.-smoothstep(runup-.35,runup+.15,washShore))*smoothstep(-5.,-2.,shore)*wash;
        if(wet>0.) top=max(top,sand+.018*wet);
        visible=top>ground;
        // Clip the columns to their bed, including the very thin advancing wash.
        dimensions.y=min(scale.y,(top-ground)/data.w);
        p.y=top-dimensions.y*data.w*.5;
        foam=ridge*curl*smoothstep(-4.5,-2.5,front)
          +wet*(.52+.42*exp(-pow((washShore-runup)/.60,2.)))
          +.85*exp(-pow(rock.z/.4,2.))*smoothstep(-.08,.28,h)*(1.-coast);
        if(coast>=1.) foam*=smoothstep(0.,.12,rock.z);
      }
      waterShape=vec4(p,dimensions.y);
      waterSurface=vec3(foam,coast,visible ? 1. : 0.);
      if(kind==1.&&!simulate) {
        p=waterShapeIn.xyz; dimensions.y=waterShapeIn.w;
        foam=waterSurfaceIn.x; coast=waterSurfaceIn.y; visible=waterSurfaceIn.z>.5;
      }
      if(kind==6.) {
        float u=p.z, shore=p.y;
        float incoming=waveFront(p.x,0.);
        float front=waveFront(p.x,obstacle(vec2(p.x,shore+incoming)).y), curl=breaking(front);
        // Separate cubes curl forward and fall ahead of the collapsing crest.
        float lip=front+u*.80*curl;
        p.z=shore+lip;
        p.y=.10+.44*curl+sin(u*3.141593)*.15*curl-u*u*.53*curl;
        p.y+=floor((-.28+lip*.13)/.05)*.05*smoothstep(-5.,-2.,lip);
        dimensions*=curl;
        visible=curl>.08&&obstacle(p.xz).x<min(p.y-dimensions.y*data.w*.5,-.1);
      }
      if(kind==3.) p+=moonPosition;
      if(kind==2.||kind==4.) p.x*=framing;
      center=p;
      if(kind==1.) center.y+=dimensions.y*data.w*.5;
      if(kind==5.) {
        // Preserve the voxel shape while preventing subpixel stars on small displays.
        float depth=(vp*vec4(p,1.)).w;
        float projection=length(vec3(vp[0][1],vp[1][1],vp[2][1]));
        dimensions*=max(1.,2.5*depth/(projection*viewportHeight*data.w));
      }
      // Mirror three faces toward the camera instead of submitting hidden faces.
      vec3 sides=step(vec3(0.),eye-p)*2.-1.;
      world=p+position*sides*dimensions*data.w;
      face=normal*sides;
      local=position;
      albedo=tint.rgb;
      if(kind==1.&&!simulate) litColor=normal.y>.5 ? waterTopIn : normal.z>.5 ? waterFrontIn : waterSideIn;
      else litColor=shade();
      if(simulate) {
        world=center;
        face=vec3(0.,1.,0.); waterTop=shade();
        face=vec3(p.x<0. ? 1. : -1.,0.,0.); waterSide=shade();
        face=vec3(0.,0.,1.); waterFront=shade();
      }
      gl_Position=visible ? vp*vec4(world,1.) : vec4(2.,2.,2.,1.);
      // Push celestial depth beyond the sea without changing angular size or cube relief.
      if(kind==3.) gl_Position=vp*vec4(eye+(world-eye)*2.9,1.);
      if(kind==5.) gl_Position.z=gl_Position.w*.9999999;
      if(simulate) gl_Position=vec4(0.);
    }`;
  const fragment = (type, opaque = false) => `#version 300 es
    precision highp float;
    in vec3 world;
    in vec3 face;
    in vec3 local;
    in vec3 albedo;
    in vec3 litColor;
    flat in vec3 center;
    const float kind=${type}.;
    flat in float foam;
    flat in float coast;
    uniform vec3 moonPosition;
    uniform vec3 eye;
    out vec4 color;
    float hash(vec2 p) { return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
    void main() {
      vec3 c=litColor;
      if(kind==1.) {
        float top=max(face.y,0.);
        float lace=.5+.25*sin(center.x*2.1+center.z*3.2)+.25*sin(center.x*5.3-center.z*1.3);
        float bubbles=hash(floor(world.xz/.06));
        float coverage=foam*(.60+.40*lace);
        vec3 whitewater=vec3(.18,.23,.27)*(.65+.35*top);
        if(coast>=1.) {
          // On the sand, draw only foam flecks. Their gaps expose sand, not blue water.
          ${opaque ? "" : "if(coverage<.08+bubbles*.55) discard;"}
          c=whitewater*(.45+.55*smoothstep(0.,.75,foam));
        } else {
          float froth=smoothstep(.12,.70,coverage-.15*bubbles);
          c=mix(c,whitewater,froth);
        }
      }
      if(kind==3.) {
        // Keep the sea opaque even between the voxel columns beside a rock.
        if((eye+(world-eye)*2.9).y<0.) discard;
      }
      vec3 edges=abs(local)*(1.-abs(face));
      float edge=max(edges.x,max(edges.y,edges.z));
      if(kind!=5.) c*=1.-smoothstep(.43,.50,edge)*(kind==3. ? .015 : .10);
      color=vec4(pow(c,vec3(.78)),1.);
    }`;
  const screenVertex = `#version 300 es
    out vec2 uv;
    void main() {
      vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
      uv=p; gl_Position=vec4(p*2.-1.,1.,1.);
    }`;
  const skyFragment = `#version 300 es
    precision highp float;
    in vec2 uv;
    uniform vec2 moonScreen;
    uniform float aspect;
    uniform float horizon;
    out vec4 color;
    void main() {
      float altitude=max(0.,uv.y-horizon);
      vec3 c=mix(vec3(.031,.055,.09),vec3(.007,.014,.029),smoothstep(0.,.48,altitude));
      float dusk=pow(smoothstep(.43,1.08,uv.x),1.4)*exp(-altitude*13.);
      c+=vec3(.15,.042,.13)*dusk;
      float d=length((uv-moonScreen)*vec2(aspect,1.));
      c+=vec3(.006,.009,.012)*exp(-d*24.);
      if(uv.y<horizon) c=vec3(.006,.013,.022);
      // A fine horizon rim separates the celestial silhouette from its reflection.
      c+=vec3(.014,.024,.034)*exp(-abs(uv.y-horizon)*1000.);
      c*=1.-.22*length((uv-.5)*vec2(1.,.8));
      color=vec4(pow(c,vec3(.86)),1.);
    }`;
  function material(type, opaque = false) {
    const shader = program(vertex(type), fragment(type, opaque));
    const uniforms = Object.fromEntries(["vp", "time", "moonPosition", "moonVisibility", "eye", "framing", "viewportHeight", "obstacles"].map((n) => [n, gl.getUniformLocation(shader, n)]));
    return { shader, uniforms };
  }
  const materials = Array.from({ length: 7 }, (_, type) => material(type, type === 1));
  const waveProgram = program(vertex(1, true), `#version 300 es
    precision highp float;
    out vec4 color;
    void main() { color=vec4(0.); }`, ["waterShape", "waterSurface", "waterTop", "waterSide", "waterFront"]);
  const waveUniforms = Object.fromEntries(["time", "moonPosition", "eye"].map((n) => [n, gl.getUniformLocation(waveProgram, n)]));
  const sky = program(screenVertex, skyFragment);
  const skyUniforms = Object.fromEntries(["moonScreen", "aspect", "horizon"].map((n) => [n, gl.getUniformLocation(sky, n)]));
  let seed = 9731;
  function random() {
    seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
    return seed / 4294967296;
  }
  function relief(x, z) {
    return Math.sin(x * 0.61 + Math.sin(z * 0.42)) * Math.cos(z * 0.39) + Math.sin(x * 1.7 + z * 0.8) * 0.27;
  }
  function shoreline(x) {
    return -3.5 + Math.sin(x * 0.16) * 1.3 + Math.sin(x * 0.47) * 0.45;
  }
  function sandHeight(x, z) {
    const inland = z - shoreline(x);
    const dry = Math.max(0, Math.min(1, inland / 8));
    const dunes = Math.sin(x * 0.33 + z * 0.21) * 0.48 + relief(x * 0.65, z * 0.65) * 0.3;
    const ripples = Math.sin(z * 2.4 + Math.sin(x * 0.7)) * 0.08;
    const grain = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
    const slope = inland < 5 ? inland * 0.13 : 0.65 + (inland - 5) * 0.055;
    return Math.floor((-0.28 + slope + (dunes + ripples + (grain - Math.floor(grain) - 0.5) * 0.06) * dry) / 0.05) * 0.05;
  }
  const instances = [];
  function block(x, y, z, size, color, kind, sx = 1, sy = 1, sz = 1) {
    instances.push(x, y, z, size, ...color, kind, sx, sy, sz);
  }
  for (const [near, far, step] of [[27.74, 5.1, 0.24], [5, -10, 0.12], [-10.06, -14.2, 0.24]]) {
    for (let row = 0;near - row * step > far; row++)
      for (let xi = -36 / step;xi <= 36 / step; xi++) {
        const x = xi * step, z = near - row * step;
        const top = sandHeight(x, z);
        const shelter = Math.max(0, sandHeight(x - 0.48, z - 0.48) - top, sandHeight(x, z - step) - top);
        const v = (0.8 + relief(x * 0.4, z * 0.4) * 0.15 + random() * 0.28) * Math.exp(-shelter * 2.2);
        block(x, top - 0.24, z, step, [0.106 * v, 0.105 * v, 0.101 * v], 0, 1.005, 0.48 / step, 1.005);
      }
  }
  for (const [near, far, step] of [[5, -10, 0.12], [-10.06, -35, 0.24], [-35, -95, 0.8], [-95, -260, 2.4], [-260, -1800, 12]]) {
    for (let row = 0;near - row * step > far; row++) {
      const z = near - row * step;
      const width = 32 + Math.abs(z) * 1.08;
      for (let xi = -Math.ceil(width / step);xi <= Math.ceil(width / step); xi++) {
        const x = xi * step;
        const v = 0.93 + random() * 0.14;
        block(x, sandHeight(x, z), z, step, [0.019 * v, 0.047 * v, 0.076 * v], 1, 1, Math.max(1, 0.72 / step), 1);
      }
    }
  }
  for (let xi = -150;xi <= 150; xi++)
    for (let i = 0;i < 7; i++) {
      const noise = Math.sin(xi * 127.1 + i * 311.7) * 43758.5453;
      const n = noise - Math.floor(noise);
      if (n < 0.4)
        continue;
      const x = xi * 0.24 + (n - 0.5) * 0.14;
      block(x, shoreline(x), (i + n - 0.5) / 7, 0.07 + n * 0.08, [0.13, 0.18, 0.22], 6);
    }
  for (const side of [-1, 1]) {
    const columns = new Map;
    const size = 0.36;
    for (let zi = 0;zi < 110; zi++)
      for (let xi = 24;xi < 90; xi++) {
        const z = -14 + zi * size, x = xi * size;
        let mass = 0;
        for (const [cx, cz, rx, rz, h] of [[25, 5, 14, 17, 18], [21, -3, 9, 10, 10.5], [13, -5, 4, 5, 1.5]]) {
          const inside = Math.max(0, 1 - ((x - cx) / rx) ** 2 - ((z - cz) / rz) ** 2);
          mass = Math.max(mass, Math.pow(inside, 0.85) * h);
        }
        const erosion = relief(x * 0.8, z * 0.7) * 1.5 + Math.sin(x * 1.5 + z * 0.4) * 0.65;
        const height = (mass + erosion * Math.min(1, mass / 2)) * (side === 1 ? 0.5 : 1);
        if (height > size)
          columns.set(`${xi},${zi}`, Math.floor(height / size));
      }
    for (const [key, height] of columns) {
      const [xi, zi] = key.split(",").map(Number), x = side * xi * size, z = -14 + zi * size;
      const buried = Math.min(...[[xi - 1, zi], [xi + 1, zi], [xi, zi - 1], [xi, zi + 1]].map((p) => columns.get(p.join(",")) ?? 0));
      for (let yi = Math.min(buried, height - 1);yi < height; yi++) {
        const y = -0.2 + yi * size;
        const exposure = 0.65 + 0.35 * Math.min(1, (yi - buried + 1) / 3);
        const v = (0.8 + relief(z * 0.4, y * 0.5) * 0.18 + random() * 0.2) * exposure;
        block(x + (random() - 0.5) * 0.035, y + (random() - 0.5) * 0.035, z + (random() - 0.5) * 0.035, size, [0.078 * v, 0.105 * v, 0.14 * v], 2, 1.1, 1.1, 1.1);
      }
    }
  }
  for (const [cx, cz, r] of [[-12, -11, 1.2], [-10, -16, 0.65], [14, -14, 0.9], [-16, -27, 0.6], [18, -35, 0.8]]) {
    for (let x = -r;x <= r; x += 0.3)
      for (let z = -r;z <= r; z += 0.3) {
        const h = Math.sqrt(Math.max(0, r * r - x * x - z * z)) * 0.65;
        for (let y = -0.1;y < h; y += 0.3) {
          const v = 0.7 + random() * 0.4;
          block(cx + x, y, cz + z, 0.3, [0.1 * v, 0.125 * v, 0.16 * v], 2);
        }
      }
  }
  const radius = 52, step = 1.8;
  const craters = [[-11, 31, 9], [14, 35, 7], [30, 18, 11], [7, 12, 6], [40, 6, 5], [-25, 14, 6], [22, 4, 4], [23, -18, 9], [7, -35, 6], [-26, -27, 7]];
  for (let y = -Math.floor(radius / step) * step;y <= radius; y += step)
    for (let x = -radius;x <= radius; x += step) {
      if (x * x + y * y > radius * radius)
        continue;
      let depression = 0;
      for (const [cx, cy, r] of craters) {
        const d = Math.hypot(x - cx, y - cy) / r;
        depression += Math.max(0, 1 - d * d) * 3.5 - Math.exp(-Math.pow((d - 1) / 0.16, 2)) * 0.8;
      }
      const z = Math.sqrt(radius * radius - x * x - y * y) - depression;
      const v = (0.84 + relief(x * 0.2, y * 0.2) * 0.09) * (1 - Math.min(0.23, depression * 0.06));
      block(x, y, Math.round(z * 0.22 / step) * step, step, [0.72 * v, 0.74 * v, 0.73 * v], 3, 1, 1, 1.4);
    }
  for (const [cx, cy, cz, length] of [[-100, 91, -310, 110], [75, 114, -370, 175], [150, 65, -330, 90]]) {
    for (let i = 0;i < 1150; i++) {
      const u = random(), wing = random() - 0.5;
      if (random() > Math.sin(u * Math.PI) * 0.8)
        continue;
      const x = cx + (u - 0.5) * length + wing * 10;
      const y = cy + (u - 0.5) * 18 + Math.sin(u * 9) * 2 + wing * 9;
      const z = cz + wing * 15;
      const v = 0.45 + random() * 0.55, purple = (cx + 160) / 400;
      block(Math.round(x), Math.round(y), Math.round(z), 0.9 + random() * 0.7, [(0.085 + purple * 0.035) * v, 0.1 * v, (0.15 + purple * 0.045) * v], 4);
    }
  }
  for (let i = 0;i < 1000; i++) {
    const x = (random() - 0.5) * 1500, y = 15 + random() * 660, z = -1000;
    const v = 0.1 + Math.pow(random(), 3) * 0.7;
    block(x, y, z, 0.45 + Math.sqrt(v) * 0.75, [v * 0.8, v * 0.86, v], 5);
  }
  const batches = materials.map((material, type) => {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, cubeBuffer);
    attribute(0, 3, 24, 0);
    attribute(1, 3, 24, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    const data = buffer([]);
    attribute(2, 4, 56, 0, 1);
    attribute(3, 4, 56, 16, 1);
    attribute(4, 3, 56, 32, 1);
    attribute(5, 3, 56, 44, 1);
    return { ...material, vao, data, count: 0 };
  });
  const waveVAO = gl.createVertexArray();
  gl.bindVertexArray(waveVAO);
  gl.bindBuffer(gl.ARRAY_BUFFER, batches[1].data);
  attribute(2, 4, 56, 0);
  attribute(3, 4, 56, 16);
  attribute(4, 3, 56, 32);
  attribute(5, 3, 56, 44);
  const waveState = buffer([]), waveFeedback = gl.createTransformFeedback();
  gl.bindVertexArray(batches[1].vao);
  attribute(6, 4, 64, 0, 1);
  attribute(7, 3, 64, 16, 1);
  attribute(8, 3, 64, 28, 1);
  attribute(9, 3, 64, 40, 1);
  attribute(10, 3, 64, 52, 1);
  const wash = { ...material(1), vao: gl.createVertexArray(), count: 0 };
  const screenVAO = gl.createVertexArray();
  const targets = Array.from({ length: 2 }, () => ({ framebuffer: gl.createFramebuffer(), color: gl.createTexture(), depth: gl.createRenderbuffer() }));
  let cachedMoon = null;
  const obstacles = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, obstacles);
  for (const parameter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
    gl.texParameteri(gl.TEXTURE_2D, parameter, gl.NEAREST);
  for (const parameter of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
    gl.texParameteri(gl.TEXTURE_2D, parameter, gl.CLAMP_TO_EDGE);
  function updateObstacles(framing) {
    const width = 600, rows = 568, step = 0.12, diagonal = step * Math.SQRT2;
    const field = new Float32Array(width * rows * 3), arrival = new Float64Array(width * rows);
    const rockCells = new Map;
    for (let i = 0;i < field.length; i += 3)
      field[i] = -100;
    for (let i = 0;i < instances.length; i += 11) {
      if (instances[i + 7] !== 2)
        continue;
      const x = instances[i] * framing, z = instances[i + 2], size = instances[i + 3];
      const halfX = size * instances[i + 8] * 0.5, halfZ = size * instances[i + 10] * 0.5;
      const top = instances[i + 1] + size * instances[i + 9] * 0.5;
      if (z + halfZ > -15) {
        const bounds = [x - halfX, x + halfX, z - halfZ, z + halfZ];
        for (let cz = Math.floor(bounds[2]);cz <= Math.floor(bounds[3]); cz++)
          for (let cx = Math.floor(bounds[0]);cx <= Math.floor(bounds[1]); cx++) {
            const key = `${cx},${cz}`;
            if (!rockCells.has(key))
              rockCells.set(key, []);
            rockCells.get(key).push(bounds);
          }
      }
      const left = Math.max(0, Math.floor((x - halfX + 36) / step)), right = Math.min(width - 1, Math.ceil((x + halfX + 36) / step) - 1);
      const back = Math.max(0, Math.floor((z - halfZ + 40) / step)), front = Math.min(rows - 1, Math.ceil((z + halfZ + 40) / step) - 1);
      for (let row = back;row <= front; row++)
        for (let col = left;col <= right; col++) {
          const cell = (row * width + col) * 3;
          field[cell] = Math.max(field[cell], top);
        }
    }
    for (let i = 0;i < arrival.length; i++) {
      field[i * 3 + 2] = field[i * 3] > -100 ? 0 : 100;
      arrival[i] = i < width && field[i * 3] === -100 ? 0 : Infinity;
    }
    for (let pass = 0;pass < 2; pass++)
      for (const [dx, dy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]])
        for (let y = dy === 1 ? 1 : rows - 1;y > 0 && y < rows; y += dy)
          for (let x = dx === 1 ? 0 : width - 1;x >= 0 && x < width; x += dx) {
            const i = y * width + x;
            if (field[i * 3] > -100)
              continue;
            const a = Math.min(x > 0 ? arrival[i - 1] : Infinity, x < width - 1 ? arrival[i + 1] : Infinity);
            const b = Math.min(arrival[i - width], y < rows - 1 ? arrival[i + width] : Infinity);
            const low = Math.min(a, b), difference = Math.abs(a - b);
            if (low === Infinity)
              continue;
            const distance = difference >= step ? low + step : (a + b + Math.sqrt(2 * step * step - difference * difference)) * 0.5;
            arrival[i] = Math.min(arrival[i], distance);
          }
    for (const direction of [1, -1])
      for (let y = direction === 1 ? 0 : rows - 1;y >= 0 && y < rows; y += direction)
        for (let x = direction === 1 ? 0 : width - 1;x >= 0 && x < width; x += direction) {
          const i = (y * width + x) * 3 + 2, previousX = x - direction, previousY = y - direction;
          if (previousX >= 0 && previousX < width)
            field[i] = Math.min(field[i], field[i - direction * 3] + step);
          if (previousY >= 0 && previousY < rows) {
            field[i] = Math.min(field[i], field[i - direction * width * 3] + step);
            for (const dx of [-1, 1])
              if (x + dx >= 0 && x + dx < width)
                field[i] = Math.min(field[i], field[i - direction * width * 3 + dx * 3] + diagonal);
          }
        }
    for (let i = 0;i < arrival.length; i++) {
      const direct = Math.floor(i / width) * step;
      field[i * 3 + 1] = Number.isFinite(arrival[i]) ? Math.min(6, Math.max(0, arrival[i] - direct)) * Math.exp(-field[i * 3 + 2] / 8) : 0;
    }
    const padded = field.slice();
    for (let row = 1;row < rows - 1; row++)
      for (let col = 1;col < width - 1; col++) {
        const i = (row * width + col) * 3;
        for (let dz = -1;dz <= 1; dz++)
          for (let dx = -1;dx <= 1; dx++)
            padded[i] = Math.max(padded[i], field[i + (dz * width + dx) * 3]);
      }
    gl.bindTexture(gl.TEXTURE_2D, obstacles);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB32F, width, rows, 0, gl.RGB, gl.FLOAT, padded);
    function contact(x, z, size) {
      const col = Math.floor((x + 36) / step), row = Math.floor((z + 40) / step);
      if (col < 0 || col >= width || row < 0 || row >= rows)
        return [-100, 0, 100];
      const i = (row * width + col) * 3;
      let top = field[i];
      if (field[i + 2] < size + step) {
        const left = Math.max(0, Math.floor((x - size * 0.5 + 36) / step)), right = Math.min(width - 1, Math.floor((x + size * 0.5 + 36) / step));
        const back = Math.max(0, Math.floor((z - size * 0.5 + 40) / step)), front = Math.min(rows - 1, Math.floor((z + size * 0.5 + 40) / step));
        for (let y = back;y <= front; y++)
          for (let x = left;x <= right; x++)
            top = Math.max(top, field[(y * width + x) * 3]);
      }
      return [top, field[i + 1], field[i + 2]];
    }
    function clip(x, z, size) {
      let tiles = [[x - size * 0.5, x + size * 0.5, z - size * 0.5, z + size * 0.5]];
      const candidates = new Set;
      for (let cz = Math.floor(z - size * 0.5);cz <= Math.floor(z + size * 0.5); cz++)
        for (let cx = Math.floor(x - size * 0.5);cx <= Math.floor(x + size * 0.5); cx++)
          for (const bounds of rockCells.get(`${cx},${cz}`) ?? [])
            candidates.add(bounds);
      for (const [left, right, back, front] of candidates) {
        const remaining = [];
        for (const [l, r, b, f] of tiles) {
          if (right <= l || left >= r || front <= b || back >= f) {
            remaining.push([l, r, b, f]);
            continue;
          }
          const il = Math.max(l, left), ir = Math.min(r, right), ib = Math.max(b, back), iff = Math.min(f, front);
          if (l < il)
            remaining.push([l, il, b, f]);
          if (ir < r)
            remaining.push([ir, r, b, f]);
          if (b < ib)
            remaining.push([il, ir, b, ib]);
          if (iff < f)
            remaining.push([il, ir, iff, f]);
        }
        tiles = remaining;
        if (!tiles.length)
          break;
      }
      return tiles;
    }
    return { contact, clip };
  }
  function updateBatches(aspect, eye) {
    const framing = Math.min(1, aspect / 1.5), obstacles = updateObstacles(framing);
    // Spread the fixed star field across wide skies without enlarging the cubes.
    const starFraming = Math.max(1, aspect / 1.5);
    const visible = batches.map(() => []), shoreWash = [], slope = Math.tan(52 * Math.PI / 360) * aspect;
    const matrix = viewProjection(eye, aspect);
    for (let i = 0;i < instances.length; i += 11) {
      const type = instances[i + 7], size = instances[i + 3];
      const x = instances[i] * (type === 5 ? starFraming : type === 2 || type === 4 ? framing : 1), z = instances[i + 2];
      if (type !== 3 && type !== 6) {
        const radius = size * Math.max(instances[i + 8], instances[i + 9], instances[i + 10]);
        const depth = eye[2] - z;
        if (depth + radius < 0 || Math.abs(x) > Math.max(0, depth) * slope + radius * 2 + 1)
          continue;
        const y = type === 1 ? 0 : instances[i + 1];
        const halfY = type === 1 ? 1.6 : size * instances[i + 9] * 0.5;
        const clipY = matrix[5] * y + matrix[9] * z + matrix[13];
        const clipW = matrix[7] * y + matrix[11] * z + matrix[15];
        const margin = Math.abs(matrix[5]) * halfY + Math.abs(matrix[9]) * radius + Math.abs(matrix[7]) * halfY + Math.abs(matrix[11]) * radius;
        if (Math.abs(clipY) > clipW + margin)
          continue;
      }
      const rock = type === 1 ? obstacles.contact(x, z, size) : [-100, 0, 100];
      if (type === 1) {
        const shore = z - shoreline(x);
        if (shore > 3.2)
          continue;
        if (z > -15 && rock[2] < size + 0.12) {
          for (const [left, right, back, front] of obstacles.clip(x, z, size)) {
            const tile = instances.slice(i, i + 11), tx = (left + right) * 0.5, tz = (back + front) * 0.5;
            tile[0] = tx;
            tile[1] = sandHeight(tx, tz);
            tile[2] = tz;
            tile[8] = (right - left) / size;
            tile[10] = (front - back) / size;
            const destination = tz - shoreline(tx) >= -2.001 ? shoreWash : visible[1];
            const contact = obstacles.contact(tx, tz, 0);
            destination.push(...tile, -100, contact[1], contact[2]);
          }
          continue;
        }
        if (rock[0] > 1.6)
          continue;
      }
      const destination = type === 1 && z - shoreline(x) >= -2.001 ? shoreWash : visible[type];
      const instance = instances.slice(i, i + 11);
      if (type === 5) instance[0] = x;
      if (type === 2 && instance[1] < 0) {
        const halfX = size * instance[8] * 0.5, halfZ = size * instance[10] * 0.5;
        const bottom = Math.min(instance[1] - size * instance[9] * 0.5, ...[-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dz) => sandHeight(x + dx * halfX, z + dz * halfZ) - 0.12)));
        const top = instance[1] + size * instance[9] * 0.5;
        instance[1] = (top + bottom) * 0.5;
        instance[9] = (top - bottom) / size;
      }
      destination.push(...instance, ...rock);
    }
    const oceanCount = visible[1].length / 14;
    for (const value of shoreWash)
      visible[1].push(value);
    wash.count = shoreWash.length / 14;
    batches.forEach((batch, i) => {
      batch.count = visible[i].length / 14;
      gl.bindBuffer(gl.ARRAY_BUFFER, batch.data);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(visible[i]), gl.STATIC_DRAW);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, waveState);
    gl.bufferData(gl.ARRAY_BUFFER, batches[1].count * 64, gl.DYNAMIC_COPY);
    gl.bindVertexArray(wash.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, cubeBuffer);
    attribute(0, 3, 24, 0);
    attribute(1, 3, 24, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, batches[1].data);
    attribute(2, 4, 56, oceanCount * 56, 1);
    attribute(3, 4, 56, oceanCount * 56 + 16, 1);
    attribute(4, 3, 56, oceanCount * 56 + 32, 1);
    attribute(5, 3, 56, oceanCount * 56 + 44, 1);
    gl.bindBuffer(gl.ARRAY_BUFFER, waveState);
    attribute(6, 4, 64, oceanCount * 64, 1);
    attribute(7, 3, 64, oceanCount * 64 + 16, 1);
    attribute(8, 3, 64, oceanCount * 64 + 28, 1);
    attribute(9, 3, 64, oceanCount * 64 + 40, 1);
    attribute(10, 3, 64, oceanCount * 64 + 52, 1);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }
  function viewProjection(eye, aspect) {
    const pitch = -0.026, c = Math.cos(pitch), s = Math.sin(pitch);
    const view = [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, -eye[0], -c * eye[1] - s * eye[2], s * eye[1] - c * eye[2], 1];
    const f = 1 / Math.tan(52 * Math.PI / 360), near = 0.1, far = 2200;
    const projection = [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
    return multiply(projection, view);
  }
  let elapsed = 3.5;
  const moonOffset = [0, 0], moonVelocity = [0, 0];
  let lastPointer = null, moonHit = null;
  function startPointer(e) {
    lastPointer = { x: e.clientX, y: e.clientY, time: e.timeStamp, id: e.pointerId };
  }
  function movePointer(e) {
    const previous = lastPointer;
    startPointer(e);
    if (!previous || previous.id !== e.pointerId || !moonHit)
      return;
    const dx = e.clientX - previous.x, dy = e.clientY - previous.y, length2 = dx * dx + dy * dy;
    if (!length2)
      return;
    const x = previous.x - moonHit.x, y = previous.y - moonHit.y;
    const radius = moonHit.radius + (e.pointerType === "touch" ? 10 : 2);
    const b = x * dx + y * dy, disc = b * b - length2 * (x * x + y * y - radius * radius);
    if (disc < 0)
      return;
    let enter = Math.max(0, (-b - Math.sqrt(disc)) / length2);
    let leave = Math.min(1, (-b + Math.sqrt(disc)) / length2);
    if (dy > 0)
      leave = Math.min(leave, (moonHit.horizon - previous.y) / dy);
    else if (dy < 0)
      enter = Math.max(enter, (moonHit.horizon - previous.y) / dy);
    else if (previous.y > moonHit.horizon)
      return;
    if (leave <= enter)
      return;
    const seconds = Math.max(0.001, (e.timeStamp - previous.time) / 1000);
    const speed = Math.sqrt(length2) / seconds / moonHit.height;
    const impulse = (leave - enter) * moonHit.worldPerPixel * (5 + 5 * Math.min(speed, 6));
    moonVelocity[0] += dx * impulse;
    moonVelocity[1] -= dy * impulse;
    const velocity = Math.hypot(...moonVelocity);
    if (velocity > 1200)
      for (let i = 0;i < 2; i++)
        moonVelocity[i] *= 1200 / velocity;
  }
  function resetPointer() {
    lastPointer = null;
  }
  function resize() {
    lastPointer = null;
    moonHit = null;
    const aspect = canvas.width / canvas.height, portrait = Math.max(0, Math.min(1, (1.2 - aspect) / 0.7));
    updateBatches(aspect, [0, 4.8 - portrait * 1.4, 16 - portrait * 8]);
    for (const target of targets) {
      gl.bindTexture(gl.TEXTURE_2D, target.color);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindRenderbuffer(gl.RENDERBUFFER, target.depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, canvas.width, canvas.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.color, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, target.depth);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw new Error("Incomplete beach framebuffer");
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, obstacles);
    cachedMoon = null;
  }
  function render(dt, animated) {
    elapsed += dt;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, obstacles);
    if (animated) {
      const decay = Math.exp(-3.2 * dt), c = Math.cos(8 * dt), s = Math.sin(8 * dt);
      for (let i = 0;i < 2; i++) {
        const x = moonOffset[i], v = moonVelocity[i], b = (v + 3.2 * x) / 8;
        moonOffset[i] = decay * (x * c + b * s);
        moonVelocity[i] = decay * ((8 * b - 3.2 * x) * c - (8 * x + 3.2 * b) * s);
      }
      if (Math.hypot(...moonOffset, ...moonVelocity) < 0.0001) {
        moonOffset.fill(0);
        moonVelocity.fill(0);
      }
    }
    const aspect = canvas.width / canvas.height;
    const portrait = Math.max(0, Math.min(1, (1.2 - aspect) / 0.7));
    const eye = [0, 4.8 - portrait * 1.4, 16 - portrait * 8];
    const vp = viewProjection(eye, aspect);
    const moonPosition = [-200 * Math.min(1, aspect / 1.65) + moonOffset[0], -8 + moonOffset[1], -700];
    const moonHeight = Math.max(-1, Math.min(1, (moonPosition[1] - eye[1] * (1 - 1 / 2.9)) / 52));
    const moonVisibility = (Math.acos(-moonHeight) + moonHeight * Math.sqrt(1 - moonHeight * moonHeight)) / Math.PI;
    const project = (p) => {
      const c = [0, 0, 0, 0].map((_, r) => p.reduce((sum, v, col) => sum + vp[col * 4 + r] * v, 0));
      return [c[0] / c[3] * 0.5 + 0.5, c[1] / c[3] * 0.5 + 0.5];
    };
    const moon = project([...moonPosition, 1]);
    const moonTop = project([moonPosition[0], moonPosition[1] + 52, moonPosition[2], 1]);
    const horizon = project([0, 0, -1800, 1]);
    const rect = canvas.getBoundingClientRect(), radius = (moonTop[1] - moon[1]) * rect.height;
    moonHit = {
      x: rect.left + moon[0] * rect.width,
      y: rect.top + (1 - moon[1]) * rect.height,
      radius,
      horizon: rect.top + (1 - horizon[1]) * rect.height,
      height: rect.height,
      worldPerPixel: 52 / radius
    };
    gl.useProgram(waveProgram);
    gl.bindVertexArray(waveVAO);
    gl.uniform1f(waveUniforms.time, elapsed);
    gl.uniform3fv(waveUniforms.moonPosition, moonPosition);
    gl.uniform3fv(waveUniforms.eye, eye);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, waveFeedback);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, waveState);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, batches[1].count);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.disable(gl.CULL_FACE);
    const draw = ({ shader, uniforms, vao, count }) => {
      if (!count)
        return;
      gl.useProgram(shader);
      gl.bindVertexArray(vao);
      gl.uniformMatrix4fv(uniforms.vp, false, vp);
      gl.uniform1f(uniforms.time, elapsed);
      gl.uniform3fv(uniforms.moonPosition, moonPosition);
      gl.uniform3fv(uniforms.eye, eye);
      gl.uniform1f(uniforms.moonVisibility, moonVisibility);
      gl.uniform1i(uniforms.obstacles, 0);
      gl.uniform1f(uniforms.framing, Math.min(1, aspect / 1.5));
      gl.uniform1f(uniforms.viewportHeight, Math.min(canvas.height, canvas.clientHeight));
      gl.drawElementsInstanced(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0, count);
    };
    if (!cachedMoon || moonPosition.some((v, i) => v !== cachedMoon[i])) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets[0].framebuffer);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(sky);
      gl.bindVertexArray(screenVAO);
      gl.uniform2fv(skyUniforms.moonScreen, moon);
      gl.uniform1f(skyUniforms.aspect, aspect);
      gl.uniform1f(skyUniforms.horizon, horizon[1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST);
      for (const type of [0, 2, 3, 4])
        draw(batches[type]);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      draw(batches[5]);
      gl.disable(gl.BLEND);
      cachedMoon = moonPosition;
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, targets[0].framebuffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets[1].framebuffer);
    gl.blitFramebuffer(0, 0, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets[1].framebuffer);
    gl.enable(gl.DEPTH_TEST);
    draw({ ...batches[1], count: batches[1].count - wash.count });
    draw(wash);
    draw(batches[6]);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, targets[1].framebuffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  return {
    resize,
    render,
    pointerdown: startPointer,
    pointermove: movePointer,
    pointerup: resetPointer,
    pointerleave: resetPointer,
    resetPointer
  };
}

// One context, cube mesh, frame limiter, and set of controls for both scenes.
const canvas = document.querySelector("canvas");
const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "low-power" });
if (!gl) {
  document.querySelector("#fallback").style.display = "grid";
  document.querySelectorAll(".controls input").forEach((input) => {
    input.disabled = true;
  });
} else {
  start(gl);
}
function start(gl) {
  function program(vs, fs, feedback) {
    const shaders = [vs, fs].map((source, i) => {
      const shader = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(shader));
      return shader;
    });
    const p = gl.createProgram();
    shaders.forEach((s) => gl.attachShader(p, s));
    if (feedback)
      gl.transformFeedbackVaryings(p, feedback, gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(p));
    shaders.forEach((s) => gl.deleteShader(s));
    return p;
  }
  function buffer(data) {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    return b;
  }
  function attribute(index, size, stride, offset, divisor = 0) {
    gl.enableVertexAttribArray(index);
    gl.vertexAttribPointer(index, size, gl.FLOAT, false, stride, offset);
    gl.vertexAttribDivisor(index, divisor);
  }
  function multiply(projection, view) {
    const result = new Float32Array(16);
    for (let col = 0;col < 4; col++)
      for (let row = 0;row < 4; row++)
        for (let k = 0;k < 4; k++) {
          result[col * 4 + row] += projection[k * 4 + row] * view[col * 4 + k];
        }
    return result;
  }
  const cube = [], cubeIndices = [];
  const faces = [
    [[1, 0, 0], [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]]],
    [[0, 1, 0], [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]]],
    [[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]]
  ];
  for (const [normal, corners] of faces) {
    const base = cube.length / 6;
    for (const corner of corners)
      cube.push(...corner.map((v) => v * 0.5), ...normal);
    for (const i of [0, 1, 2, 0, 2, 3])
      cubeIndices.push(base + i);
  }
  const cubeBuffer = buffer(cube), cubeIndexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cubeIndexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(cubeIndices), gl.STATIC_DRAW);
  const shared = { gl, canvas, program, buffer, attribute, cubeBuffer, cubeIndexBuffer, cubeIndices, multiply };
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const staticBackground = document.querySelector("#static-background");
  const choices = document.querySelectorAll('input[name="scene"]');
  let backgroundPreference = null, selected = "space";
  try {
    const saved = localStorage.getItem("static-background");
    if (saved === "true" || saved === "false")
      backgroundPreference = saved === "true";
    if (localStorage.getItem("background-scene") === "beach")
      selected = "beach";
  } catch {}
  staticBackground.checked = backgroundPreference ?? motion.matches;
  let paused = staticBackground.checked, frame = null, previous = null, nextRender = 0;
  const scenes = {};
  let scene;
  function requestFrame() {
    if (frame === null && !document.hidden && !gl.isContextLost())
      frame = requestAnimationFrame(render);
  }
  function suspend() {
    cancelAnimationFrame(frame);
    frame = null;
    previous = null;
    scene?.resetPointer();
  }
  function resize() {
    if (gl.isContextLost())
      return;
    scene.resetPointer();
    // Keep each scene's existing pixel budget, independent of refresh rate.
    const ratio = selected === "beach" ? Math.min(devicePixelRatio || 1, 2, Math.sqrt(1200000 / (innerWidth * innerHeight))) : Math.min(devicePixelRatio || 1, 1.5, 1920 / innerWidth);
    canvas.width = Math.round(innerWidth * ratio);
    canvas.height = Math.round(innerHeight * ratio);
    gl.activeTexture(gl.TEXTURE0);
    scene.resize();
    requestFrame();
  }
  function selectScene(value) {
    suspend();
    selected = value;
    // Build lazily and reuse resources; switches never add another animation loop.
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(null);
    scene = scenes[value] ??= value === "beach" ? createBeachScene(shared) : createSpaceScene(shared);
    document.documentElement.dataset.scene = value;
    choices.forEach((input) => {
      input.checked = input.value === value;
    });
    const beach = value === "beach";
    canvas.setAttribute("aria-label", beach ? "A moonlit voxel beach with breaking waves. Move your pointer or swipe across the moon to bob it. Press Space to pause." : "A golden voxel star feeding a black hole's rotating accretion disk, with faint voxel galaxies and nebulae in the distance. Move your pointer or swipe to disturb the stream. Press Space to pause.");
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue("--page-background").trim();
    resize();
  }
  function updateMotion(savePreference = false) {
    paused = staticBackground.checked;
    if (savePreference) {
      backgroundPreference = paused;
      try {
        localStorage.setItem("static-background", String(paused));
      } catch {}
    }
    suspend();
    if (!paused)
      requestFrame();
  }
  function render(now) {
    frame = null;
    const interval = 1000 / 60;
    if (!paused && previous !== null && now < nextRender - 0.1) {
      requestFrame();
      return;
    }
    // Preserve a 60 Hz deadline without drifting to 48 fps on 144 Hz displays.
    nextRender = previous === null ? now + interval : now + interval - Math.max(0, now - nextRender) % interval;
    const dt = !paused && previous !== null ? (now - previous) / 1000 : 0;
    previous = now;
    scene.render(dt, !paused);
    if (!paused)
      requestFrame();
  }
  staticBackground.addEventListener("change", () => updateMotion(true));
  choices.forEach((input) => input.addEventListener("change", () => {
    if (!input.checked)
      return;
    selectScene(input.value);
    try {
      localStorage.setItem("background-scene", input.value);
    } catch {}
  }));
  for (const type of ["pointerenter", "pointerdown", "pointermove", "pointerup"]) {
    canvas.addEventListener(type, (event) => {
      if (!event.isPrimary || paused || document.hidden)
        return;
      scene[type === "pointerenter" ? "pointerdown" : type](event);
    });
  }
  canvas.addEventListener("pointerleave", () => scene.pointerleave());
  window.addEventListener("pointercancel", () => scene.resetPointer());
  window.addEventListener("blur", () => scene.resetPointer());
  window.addEventListener("resize", resize);
  window.addEventListener("keydown", (event) => {
    if (event.code === "Space" && event.target === document.body) {
      event.preventDefault();
      staticBackground.checked = !staticBackground.checked;
      updateMotion(true);
    }
  });
  motion.addEventListener("change", () => {
    if (backgroundPreference !== null)
      return;
    staticBackground.checked = motion.matches;
    updateMotion();
  });
  document.addEventListener("visibilitychange", () => {
    suspend();
    if (!document.hidden)
      requestFrame();
  });
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    suspend();
  });
  canvas.addEventListener("webglcontextrestored", () => location.reload());
  selectScene(selected);
}
