// Native WebGL 2 voxel scenes. Shared controls and rendering lifecycle follow below.
import { createChristmasScene } from "./christmas.js";

function createSpaceScene({ gl, canvas, compilePrograms, buffer, attribute, cubeBuffer, cubeIndexBuffer, cubeIndices, multiply }) {
  // Rendering and simulation use the same path so strokes hit the visible stream.
  const streamPath = `
    float eruptionAge(float clock) {
      return mod(clock+1.8*sin(clock*.19)+5.,21.)-5.;
    }
    // Evaluate each parcel at its launch time, even while feedback is asleep.
    float surge(float launchTime) {
      float age=eruptionAge(launchTime-1.5);
      return 1.-smoothstep(0.,2.2,abs(age));
    }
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
      float wave=surge(clock-travel/.065)*(1.-merge);
      width*=.88+.63*wave;
      path.y+=wave*(.21+.12*sin(parcel.z+u*6.));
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
      // The shoulder strains ahead of each pulse, then recoils as the cap sheds.
      float f2=facing*facing;
      float tension=surge(time+1.25)-.38*surge(time-.65);
      p-=across*(.13+.14*tension)*f2*f2;
      p+=pull*(.31+.64*tension+.09*sin(time*1.6))*f2*facing;
      if(facing>.42) {
        // Broad, uneven folds strain toward the release area, not into a pointed neck.
        float strain=smoothstep(.42,.86,facing)*(1.-smoothstep(.96,1.,facing));
        float fold=sin(across.y*2.8+across.z*1.9+.65*sin(across.z*2.3-time*.65)+time*.57);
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
    uniform float starScale;
    uniform float phaseOffset;
    uniform highp sampler2D feeding;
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
        // Kepler-inspired differential rotation, deliberately slow (angular speed precomputed in tint.w).
        float a=p.y - time * tint.w;
        float ripple=sin(a*3.+p.x*7.-time*.12)*.035+sin(a*7.-p.x*11.+time*.09)*.015;
        p=disk(vec3(cos(a)*p.x,p.z+ripple,sin(a)*p.x));
        rotation=turn(a);
      } else if(type<1.5) {
        rotation=turn(time*.045);
        p=rotation*p;
        vec3 pull=normalize(vec3(1.,-.30,0.));
        float facing=max(dot(normalize(p),pull),0.);
        float cells=sin(p.y*3.+time*.6+sin(p.z*4.))*sin(p.x*3.-time*.4+p.z*2.);
        emission.gb*=.65+.48*smoothstep(-.6,.7,cells);
        emission+=vec3(.6,.5,.21)*surge(time)*smoothstep(.52,.94,facing);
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
          emission=mix(vec3(.3,.95,1.8),emission,smoothstep(.2,.85,recovery.z));
          merge=1.; egress=0.; rotation=turn(atan(local.z,local.x));
          size*=1.-smoothstep(.65,1.,recovery.z);
        } else {
          float u, angle;
          // In the detached program the unused return value (spread/ripple) is eliminated.
          float travel=ejecta ? recovery.y : fract(positionPhase.w+phaseOffset);
          vec3 path=streamPoint(data.xyz,travel,time,u,merge,angle);
          float pulse=surge(time-travel/.065);
          size*=.93+.46*pulse;
          emission+=vec3(.55,.54,.42)*pulse;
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
      } else if(type>6.5) {
        // Static seeds drive both magnetic loops and polar outflow. No particle uploads.
        if(tint.w<0.) {
          float travel=fract(data.x+time*.58);
          // Every height reads the same charge so even the tips discharge immediately.
          float power=texelFetch(feeding,ivec2(0),0).b;
          float height=.78+travel*(2.+travel*5.);
          float spin=data.y+travel*5.-time*2.;
          float radius=(.075+.37*travel)*data.z*(1.+.3*sin(travel*18.-time*4.))*(.42+.12*power);
          p=disk(vec3(cos(spin)*radius,0.,sin(spin)*radius))+vec3(-.16,1.,-.28)*height*tint.x;
          size*=(.46+.22*power)*(1.-smoothstep(.58+.18*power,1.,travel))*smoothstep(0.,.045,travel);
          emission=mix(vec3(1.5,1.7,2.),vec3(.19,.36,1.3),data.z)*(.115+power*power*1.35);
        } else {
          float age=eruptionAge(time+tint.w);
          // Stagger lifetimes instead of stopping the entire arch at its peak.
          // Each cube makes one continuous pass from beneath one foot to the other.
          float flight=(age+5.-4.8*data.x)/(4.8+.55*data.z);
          if(flight<=0. || flight>=1.) { gl_Position=vec4(2.,2.,2.,1.); return; }
          float arc=flight*3.14159;
          float crest=sin(arc);
          float drift=.22*sin(time*.24+tint.w);
          vec3 axis=vec3(normalize(tint.xy+drift*vec2(-tint.y,tint.x)),-.16);
          vec3 tangent=vec3(-axis.y,axis.x,0.);
          float height=crest*(1.86+.28*data.y+.12*sin(data.y*7.+arc*4.-time));
          vec3 loop=axis*(2.14+height)+tangent*cos(arc)*(.97+.13*data.y);
          loop.z+=.18*data.z+.19*sin(arc*3.+data.y+time);
          p=vec3(-4.7,1.8,0.)+loop;
          if(tint.w==0. && data.x>.4) {
            // The trailing strands peel off over the crest and meet the moving stream.
            float tear=smoothstep(.43,.98,flight);
            float u, join, angle;
            float travel=max(.015,(age-1.5)*.065+.035*data.z);
            vec3 target=streamPoint(vec3(data.x,.55*data.y,arc),travel,time,u,join,angle);
            p=mix(p,target,tear);
            p.xy+=vec2(3.4,2.6)*tear*(1.-tear);
            size*=1.-smoothstep(.93,1.,flight);
          }
          emission=vec3(1.65,.24,.035)+vec3(.25,.62,.32)*(1.-abs(data.y));
        }
      } else if(type>5.5) {
        // Thin-lens deflection in the plane through the hole, cached with the sky.
        vec3 lens=vec3(5.3,-.45,0.)-eye;
        vec3 ray=p-eye;
        float depth=dot(ray,lens)/dot(lens,lens);
        vec3 offset=ray/depth-lens;
        float r2=max(dot(offset,offset),.0001);
        float bend=.5*(sqrt(1.+9./r2)-1.)*(1.-smoothstep(6.,25.,r2));
        p+=offset*depth*bend;
        size*=1.+min(bend,.6);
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
      if(type==6. && tint.w<4.5) {
        // Keep distant stars at least 1.25 screen pixels wide, without inflating nebulae.
        float depth=(vp*vec4(p,1.)).w;
        size=max(size,depth*starScale);
      }
      vec3 vWorld=p+rotation*(position*sides)*size;
      vec3 vNormal=rotation*(normal*sides);
      // The nozzle and freshly stripped plasma share a white-gold heat bloom.
      vColor=emission+vec3(1.4,1.3,.65)*egress;
      vec3 light=normalize(vec3(-4.7,1.8,0.)-p);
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
      if(type>6.5) shade=.62+top*.55;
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
    uniform float phaseOffset;
    uniform vec2 viewport;
    uniform int strokeCount;
    uniform vec4 strokes[16];
    uniform vec3 strokeSpeeds[16];
    out vec4 nextPositionPhase;
    out vec4 nextVelocityMode;
    out vec4 nextRecovery;
    ${streamPath}
    void main() {
      // Modes: attached, returning to disk, returning to star, orbiting on disk.
      float phase=fract(positionPhase.w+phaseOffset), mode=velocityMode.w;
      vec4 wake=recovery;
      vec3 offset=positionPhase.xyz, velocity=velocityMode.xyz;
      vec3 p=offset;
      if(strokeCount>0 && mode<2.5 && (mode>=.5 || wake.x>=.5)) {
        float u, merge, angle;
        vec3 base=streamPoint(data.xyz,phase,time-dt,u,merge,angle);
        p=mode<.5 ? base+offset : offset;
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
            offset=p;
            wake.x=0.; wake.y=phase;
            vec3 nextBase=streamPoint(data.xyz,min(phase+dt*.065,.999999),time,u,merge,angle);
            velocity+=(nextBase-base)/max(dt,.001);
          }
        }
      }
      if(mode<.5) {
        // Small disturbances are elastic: the curtain closes behind the pointer.
        velocity=(velocity-offset*30.*dt)*exp(-7.*dt);
        offset+=velocity*dt;
      } else if(mode>2.5) {
        // Once caught, join the disk's clockwise differential rotation and dissolve into it.
        vec2 local=offset.xz-vec2(5.3,0.);
        float radius=length(local);
        float a=atan(local.y,local.x)-dt*(.065+.16/pow(radius,1.5));
        local=vec2(cos(a),sin(a))*radius;
        float ripple=sin(a*3.+radius*7.-time*.12)*.035+sin(a*7.-radius*11.+time*.09)*.015;
        offset=vec3(local.x+5.3,-.45+.16*local.x+.28*local.y+ripple,local.y);
        wake.z+=dt;
        if(wake.z>=1.) { mode=0.; offset=vec3(0.); }
      } else {
        p=offset;
        vec3 rowX=vec3(vp[0][0],vp[1][0],vp[2][0]);
        vec3 rowY=vec3(vp[0][1],vp[1][1],vp[2][1]);
        float lenX=length(rowX), lenY=length(rowY);
        vec3 right=rowX/lenX, up=rowY/lenY;
        vec4 clip=vp*vec4(p,1.);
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
          p-=right*(ndc.x-sign(ndc.x)*.95)*clip.w/lenX;
          velocity-=right*dot(velocity,right);
        }
        if(abs(ndc.y)>.95) {
          p-=up*(ndc.y-sign(ndc.y)*.95)*clip.w/lenY;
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
      // Sample only on entry, never on subsequent orbits.
      bool landed=mode==3. && velocityMode.w!=3. && fract(data.x*103.)<.14;
      gl_PointSize=1.;
      gl_Position=vec4(landed ? 0. : 2.,0.,0.,1.);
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
  // R accumulates arrivals, B follows them gradually. G tracks the outgoing wave.
  const feedingFragment = `#version 300 es
    precision highp float;
    uniform highp sampler2D previous;
    uniform vec3 ticks;
    out vec4 color;
    void main(){
      vec4 state=round(texelFetch(previous,ivec2(0),0)*255.);
      state.g=max(0.,state.g-ticks.x);
      if(state.b>=state.r) state.r=max(0.,state.r-ticks.y);
      state.b=min(state.r,state.b+ticks.z);
      // The 2.4s wave finishes before the next four-second charge can peak.
      if(state.b>=255.) state=vec4(0.,240.,0.,0.);
      color=state/255.;
    }`;
  const blurWeights = Array.from({ length: 19 }, (_, i) => Math.exp(-((i - 9) ** 2) / 24));
  const blurWeightSum = blurWeights.reduce((sum, weight) => sum + weight, 0);
  // Hardware bilinear pairs matching the same sigma = 1.5 * sqrt(12) texel Gaussian in fewer taps.
  const linearPairs = Array.from({ length: 7 }, (_, i) => {
    const a = i * 2 + 1, b = a + 1;
    const wa = Math.exp(-(a * a) / 54), wb = Math.exp(-(b * b) / 54);
    return { w: wa + wb, o: (a * wa + b * wb) / (wa + wb) };
  });
  const linearSum = 1 + 2 * linearPairs.reduce((s, p) => s + p.w, 0);
  const blurExtractFragment = `#version 300 es
    precision highp float;
    in vec2 uv;
    uniform sampler2D image;
    uniform vec2 direction;
    out vec4 color;
    vec3 sampleLight(vec2 p) {
      vec3 c=texture(image,p).rgb;
      c*=smoothstep(.25,.85,max(c.r,max(c.g,c.b)));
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
  const blurLinearFragment = `#version 300 es
    precision highp float;
    in vec2 uv;
    uniform sampler2D image;
    uniform vec2 direction;
    out vec4 color;
    void main(){
      const float w0=${(1 / linearSum).toFixed(10)};
      const float weights[7]=float[7](${linearPairs.map((p) => (p.w / linearSum).toFixed(10)).join(",")});
      const float offsets[7]=float[7](${linearPairs.map((p) => p.o.toFixed(6)).join(",")});
      vec3 total=texture(image,uv).rgb*w0;
      for(int i=0;i<7;i++){
        vec2 offset=direction*offsets[i];
        total+=(texture(image,uv+offset).rgb+texture(image,uv-offset).rgb)*weights[i];
      }
      color=vec4(total,1.);
    }`;
  const backgroundCopyVertex = `#version 300 es
    precision highp float;
    out vec2 uv;
    void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,1.,1.);}`;
  const backgroundCopyFragment = `#version 300 es
    precision highp float;
    in vec2 uv;
    uniform sampler2D image;
    out vec4 color;
    void main(){color=vec4(texture(image,uv).rgb,1.);}`;
  const screenFragment = `#version 300 es
    precision highp float;
    in vec2 uv;
    uniform sampler2D image;
    uniform sampler2D glow;
    uniform highp sampler2D feeding;
    uniform vec2 hole;
    uniform vec3 star;
    uniform vec2 resolution;
    out vec4 color;
    float wave(float radius,float remaining) {
      float age=1.-remaining*255./240.;
      // Alternating compression and expansion, with two weaker trailing ripples.
      vec3 x=(radius-age*1.36+vec3(0.,.115,.215))/.052;
      vec3 displacement=x*exp(-x*x);
      return dot(displacement,vec3(1.,.46,.2))*smoothstep(0.,.04,age)*(1.-smoothstep(.91,1.,age));
    }
    void main(){
      vec2 sampleUV=uv;
      float remaining=texelFetch(feeding,ivec2(0),0).g;
      if(remaining>0.) {
        vec2 delta=uv-hole;
        float reach=length(max(hole,1.-hole)*resolution);
        float radius=length(delta*resolution)/reach;
        float shift=wave(radius,remaining);
        sampleUV+=delta*(.054*shift/max(radius,.05));
      }
      vec4 base=texture(image,sampleUV);
      vec3 bloom=texture(glow,sampleUV).rgb*.9;
      vec3 c=base.rgb+bloom*mix(.045,1.,base.a);
      float r=length((sampleUV-star.xy)*resolution)/star.z;
      float atmosphere=smoothstep(.96,1.04,r)*(.38*exp(-max(r-1.,0.)*7.)+.10*exp(-max(r-1.,0.)*2.8));
      c+=vec3(1.,.29,.035)*atmosphere;
      c=vec3(1.)-exp(-c*1.32);
      c=pow(c,vec3(.88));
      vec2 vd=(uv-.5)*1.2;
      float vignette=1.-.23*dot(vd,vd);
      color=vec4(c*vignette,1.);
    }`;
  const loc = (p, name) => gl.getUniformLocation(p, name);
  const compiled = compilePrograms([
    [vertex(0), fragment],
    [vertex(1), fragment],
    [vertex(2), fragment],
    [vertex(3), fragment],
    [vertex(5), fragment],
    [vertex(6), fragment],
    [vertex(2, true), fragment],
    [simulationVertex, `#version 300 es
      precision mediump float;
      out vec4 color;
      void main(){color=vec4(1./255.,0.,0.,0.);}`, ["nextPositionPhase", "nextVelocityMode", "nextRecovery"]],
    [sphereVertex, sphereFragment],
    [screenVertex, blurExtractFragment],
    [screenVertex, blurLinearFragment],
    [screenVertex, screenFragment],
    [backgroundCopyVertex, backgroundCopyFragment],
    [vertex(7), fragment],
    [screenVertex, feedingFragment],
  ]);
  function wrapVoxel(p) {
    return { program: p, vp: loc(p, "vp"), time: loc(p, "time"), eye: loc(p, "eye"), edgeColor: loc(p, "edgeColor"), starScale: loc(p, "starScale"), phaseOffset: loc(p, "phaseOffset") };
  }
  const [diskVoxels, starVoxels, voxels, surfaceVoxels, lensedVoxels, backdrop, ejectaVoxels] = compiled.slice(0, 7).map(wrapVoxel);
  const simulation = compiled[7], shadow = compiled[8], blur = [compiled[9], compiled[10]], composite = compiled[11], backgroundCopy = compiled[12];
  const outflowVoxels = wrapVoxel(compiled[13]);
  const feeding = compiled[14], ticks = loc(feeding, "ticks");
  gl.useProgram(outflowVoxels.program);
  gl.uniform1i(loc(outflowVoxels.program, "feeding"), 2);
  gl.useProgram(feeding);
  gl.uniform1i(loc(feeding, "previous"), 2);
  const simulationUniforms = Object.fromEntries(["vp", "time", "dt", "phaseOffset", "viewport", "strokeCount", "strokes", "strokeSpeeds"].map((name) => [name, loc(simulation, name)]));
  const uniforms = { shadowVP: loc(shadow, "vp"), eye: loc(shadow, "eye"), direction: blur.map((p) => loc(p, "direction")), star: loc(composite, "star"), resolution: loc(composite, "resolution") };
  gl.useProgram(composite);
  const hole = loc(composite, "hole");
  gl.uniform1i(loc(composite, "feeding"), 2);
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
  function hash2(a, b) {
    const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return n - Math.floor(n);
  }
  function noise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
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
    const omega = 0.065 + 0.16 / Math.pow(radius, 1.5);
    instances.push(radius, angle, height, size, intensity * 1.65, intensity * (0.25 + heat * 1.05), intensity * (0.04 + heat * 0.8), omega);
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
    const ct = Math.cos(cloud.tilt), st = Math.sin(cloud.tilt);
    const [cr, cg, cb] = cloud.color, [cx, cy, cz] = cloud.center;
    for (let i = 0;i < 3800; i++) {
      const u = random() * 2 - 1, angle = random() * Math.PI * 2;
      const width = 0.45 + noise(u * 3 + 8, 2) * 0.9;
      const r = Math.sqrt(random()) * width;
      const x = u * cloud.length, y = Math.sin(u * 4) * 0.8 + Math.cos(angle) * r, z = Math.sin(u * 3) * 0.5 + Math.sin(angle) * r;
      const density = noise(x * 0.8 + z * 0.5, y * 0.9) * 0.65 + noise(x * 1.9, z * 1.7) * 0.35;
      if (density < 0.36)
        continue;
      const light = (1 - u * u) * (1 - r / width * 0.65) * density * 1.7;
      const rx = x * ct - y * st;
      const ry = x * st + y * ct;
      voxel(cx + Math.round(rx / 0.12) * 0.12, cy + Math.round(ry / 0.12) * 0.12, cz + Math.round(z / 0.12) * 0.12, 0.1 + random() * 0.1, cr * light, cg * light, cb * light, 6);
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
  // Nearly aligned with the hole so parallax sweeps the core around the lens.
  galaxy(10.6, -7.7, -16, 2.4, 0.45, 0.65);
  const outflow = [];
  for (const [x, y, delay] of [[0.64, 0.77, 0], [-0.68, -0.73, 8], [0.38, -0.925, 14]]) {
    for (let i = 0; i < 1250; i++) {
      outflow.push(random(), random() * 2 - 1, random() * 2 - 1, 0.023 + random() * 0.047, x, y, 0, delay);
    }
  }
  for (let i = 0; i < 2900; i++) {
    outflow.push(random(), random() * Math.PI * 2, random(), 0.035 + random() * 0.058, i % 2 ? 1 : -1, 0, 0, -1);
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
  const outflowVAO = voxelVAO(buffer(outflow));
  const surfaceVAO = voxelVAO(buffer(surface));
  buffer(surfaceMotion);
  attribute(4, 4, 16, 0, 1);
  const streamCount = stream.length / 8;
  const streamBuffer = buffer(stream);
  const initialState = new Float32Array(streamCount * 12);
  for (let i = 0;i < streamCount; i++) {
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
  let simSyncedElapsed = 0;
  let simulateUntil = 0;
  let ejectaIdleFrames = 0;
  let ejectaQuery = null;
  const sphere = [], sphereIndices = [];
  const sphereLat = 24, sphereLon = 48;
  for (let y = 0;y <= sphereLat; y++) {
    const lat = y / sphereLat * Math.PI, sLat = Math.sin(lat), cLat = Math.cos(lat);
    for (let x = 0;x <= sphereLon; x++) {
      const lon = x / sphereLon * Math.PI * 2;
      sphere.push(sLat * Math.cos(lon), cLat, sLat * Math.sin(lon));
    }
  }
  for (let y = 0;y < sphereLat; y++)
    for (let x = 0;x < sphereLon; x++) {
      const a = y * (sphereLon + 1) + x, b = a + sphereLon + 1;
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
  const fuel = [0, 1].map(() => {
    const texture = gl.createTexture(), framebuffer = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, framebuffer };
  });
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
  const bloomTargets = [0, 1].map(() => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { texture, framebuffer: gl.createFramebuffer() };
  });
  const focalY = 1 / Math.tan(38 * Math.PI / 360);
  let bloomWidth, bloomHeight, cachedViewportHeight = 1, starScale = 0;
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
    cachedViewportHeight = Math.max(1, Math.min(canvas.height, canvas.clientHeight || innerHeight));
    starScale = 2.5 / (focalY * cachedViewportHeight);
    gl.useProgram(backdrop.program);
    gl.uniform1f(backdrop.starScale, starScale);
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
  const viewMat = new Float32Array(16), projMat = new Float32Array(16), vpMat = new Float32Array(16);
  const eyeVec = new Float32Array(3);
  function viewProjection(eye, aspect) {
    const zx = eye[0] + 0.1, zy = eye[1] - 0.8, zz = eye[2] - 0.15;
    const zLen = Math.hypot(zx, zy, zz);
    const z0 = zx / zLen, z1 = zy / zLen, z2 = zz / zLen;
    // right = normalize(cross([0, 1, 0], z)) = normalize([z2, 0, -z0])
    const rLen = Math.hypot(z2, z0);
    const r0 = z2 / rLen, r2 = -z0 / rLen;
    // up = cross(z, right)
    const u0 = z1 * r2, u1 = z2 * r0 - z0 * r2, u2 = -z1 * r0;
    const landscapeRoll = Math.atan2(u0 * 10 - u1 * 2.25, r0 * 10);
    const portrait = Math.max(0, Math.min(1, (1 - aspect) / 0.5));
    const roll = landscapeRoll * (1 - portrait) + 0.72 * portrait;
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const x0 = r0 * cr + u0 * sr, x1 = u1 * sr, x2 = r2 * cr + u2 * sr;
    const y0 = u0 * cr - r0 * sr, y1 = u1 * cr, y2 = u2 * cr - r2 * sr;
    const ex = eye[0], ey = eye[1], ez = eye[2];
    viewMat[0] = x0; viewMat[1] = y0; viewMat[2] = z0; viewMat[3] = 0;
    viewMat[4] = x1; viewMat[5] = y1; viewMat[6] = z1; viewMat[7] = 0;
    viewMat[8] = x2; viewMat[9] = y2; viewMat[10] = z2; viewMat[11] = 0;
    viewMat[12] = -(x0 * ex + x1 * ey + x2 * ez);
    viewMat[13] = -(y0 * ex + y1 * ey + y2 * ez);
    viewMat[14] = -(z0 * ex + z1 * ey + z2 * ez);
    viewMat[15] = 1;
    const near = 0.1, far = 100;
    projMat.fill(0);
    projMat[0] = focalY / aspect;
    projMat[5] = focalY;
    projMat[10] = (far + near) / (near - far);
    projMat[11] = -1;
    projMat[14] = 2 * far * near / (near - far);
    return multiply(projMat, viewMat, vpMat);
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
  function drawVoxels(shader, vao, count, vp, eye, phaseOffset = 0) {
    gl.useProgram(shader.program);
    gl.uniformMatrix4fv(shader.vp, false, vp);
    if (shader.time !== null) gl.uniform1f(shader.time, elapsed);
    gl.uniform3fv(shader.eye, eye);
    if (shader.phaseOffset !== null) gl.uniform1f(shader.phaseOffset, phaseOffset);
    gl.bindVertexArray(vao);
    gl.drawElementsInstanced(gl.TRIANGLES, cubeIndices.length, gl.UNSIGNED_SHORT, 0, count);
  }
  function render(dt, animated) {
    dt = Math.min(dt, 0.05);
    elapsed += dt;
    if (animated)
      for (let i = 0;i < 2; i++) {
        const diff = pointer[i] - smoothPointer[i];
        smoothPointer[i] = Math.abs(diff) < 1e-4 ? pointer[i] : smoothPointer[i] + diff * 0.06;
      }
    const aspect = canvas.width / canvas.height;
    const distance = Math.max(17.8, 24 / aspect);
    eyeVec[0] = -0.1 + smoothPointer[0] * 2.4;
    eyeVec[1] = 0.8 + distance * 0.38 + smoothPointer[1] * 1.6;
    eyeVec[2] = 0.15 + distance * 0.925;
    const vp = viewProjection(eyeVec, aspect);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, fuel[streamState].texture);
    if (dt > 0) {
      const strokeCount = strokes.length;
      if (strokeCount > 0) {
        hasEjecta = true;
        simulateUntil = elapsed + 16;
        ejectaIdleFrames = 0;
        for (let i = 0;i < strokeCount; i++) {
          const { from, to, dt: sdt } = strokes[i];
          const o4 = i * 4, o3 = i * 3;
          strokeData[o4] = from.x;
          strokeData[o4 + 1] = from.y;
          strokeData[o4 + 2] = to.x;
          strokeData[o4 + 3] = to.y;
          strokeSpeeds[o3] = (to.x - from.x) / sdt;
          strokeSpeeds[o3 + 1] = (to.y - from.y) / sdt;
          strokeSpeeds[o3 + 2] = sdt;
        }
      } else if (hasEjecta) {
        ejectaIdleFrames++;
      }
      // Allow both the stream gaps and the last disk charge to recover before sleeping.
      if (hasEjecta) simulateUntil = Math.max(simulateUntil, elapsed + 11);
      if (elapsed <= simulateUntil) {
        const catchup = (elapsed - dt - simSyncedElapsed) * 0.065;
        gl.useProgram(simulation);
        gl.uniformMatrix4fv(simulationUniforms.vp, false, vp);
        gl.uniform1f(simulationUniforms.time, elapsed);
        gl.uniform1f(simulationUniforms.dt, dt);
        gl.uniform1f(simulationUniforms.phaseOffset, catchup);
        gl.uniform2f(simulationUniforms.viewport, innerWidth, innerHeight);
        gl.uniform1i(simulationUniforms.strokeCount, strokeCount);
        if (strokeCount > 0) {
          gl.uniform4fv(simulationUniforms.strokes, strokeData);
          gl.uniform3fv(simulationUniforms.strokeSpeeds, strokeSpeeds);
        }
        gl.bindVertexArray(simulationVAOs[streamState]);
        gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
        gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, streamStates[1 - streamState]);
        // Add arrivals during the existing feedback pass; never read particles back to JS.
        gl.bindFramebuffer(gl.FRAMEBUFFER, fuel[streamState].framebuffer);
        gl.viewport(0, 0, 1, 1);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.DITHER);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.beginTransformFeedback(gl.POINTS);
        gl.drawArrays(gl.POINTS, 0, streamCount);
        gl.endTransformFeedback();
        gl.disable(gl.BLEND);
        gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
        gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
        streamState = 1 - streamState;
        gl.bindFramebuffer(gl.FRAMEBUFFER, fuel[streamState].framebuffer);
        gl.useProgram(feeding);
        gl.uniform3f(ticks, Math.floor(elapsed * 100) - Math.floor((elapsed - dt) * 100),
          Math.floor(elapsed * 40) - Math.floor((elapsed - dt) * 40),
          Math.floor(elapsed * 64) - Math.floor((elapsed - dt) * 64));
        gl.bindVertexArray(screenVAO);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.enable(gl.DITHER);
        gl.bindTexture(gl.TEXTURE_2D, fuel[streamState].texture);
        simSyncedElapsed = elapsed;
      }
      strokes.length = 0;
    }
    const streamPhaseOffset = (elapsed - simSyncedElapsed) * 0.065;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0.0015, 0.0018, 0.0035, 1);
    let sameView = true;
    for (let i = 0;i < 16; i++) {
      if (vp[i] !== previousVP[i]) {
        sameView = false;
        break;
      }
    }
    previousVP.set(vp);
    if (!sameView)
      bgCacheValid = false;
    if (sameView && !bgCacheValid) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, backgroundFramebuffer);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      drawVoxels(backdrop, backgroundVAO, background.length / 8, vp, eyeVec);
      bgCacheValid = true;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(shadow);
    gl.uniformMatrix4fv(uniforms.shadowVP, false, vp);
    gl.uniform3fv(uniforms.eye, eyeVec);
    gl.bindVertexArray(sphereVAO);
    gl.enable(gl.CULL_FACE);
    gl.drawElements(gl.TRIANGLES, sphereIndices.length, gl.UNSIGNED_SHORT, 0);
    gl.disable(gl.CULL_FACE);
    drawVoxels(diskVoxels, diskVAO, diskCount, vp, eyeVec);
    drawVoxels(starVoxels, starVAO, starCount, vp, eyeVec);
    drawVoxels(surfaceVoxels, surfaceVAO, surface.length / 8, vp, eyeVec);
    drawVoxels(lensedVoxels, lensedVAO, lensedCount, vp, eyeVec);
    drawVoxels(outflowVoxels, outflowVAO, outflow.length / 8, vp, eyeVec);
    drawVoxels(voxels, streamVAOs[streamState], streamCount, vp, eyeVec, streamPhaseOffset);
    if (ejectaQuery && gl.getQueryParameter(ejectaQuery, gl.QUERY_RESULT_AVAILABLE)) {
      const anyVisible = gl.getQueryParameter(ejectaQuery, gl.QUERY_RESULT);
      gl.deleteQuery(ejectaQuery);
      ejectaQuery = null;
      if (!anyVisible && ejectaIdleFrames >= 20)
        hasEjecta = false;
    }
    if (hasEjecta) {
      const startQuery = !ejectaQuery && ejectaIdleFrames >= 20 && ejectaIdleFrames % 15 === 5;
      if (startQuery) {
        ejectaQuery = gl.createQuery();
        gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, ejectaQuery);
      }
      drawVoxels(ejectaVoxels, streamVAOs[streamState], streamCount, vp, eyeVec);
      if (startQuery)
        gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
    }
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
      drawVoxels(backdrop, backgroundVAO, background.length / 8, vp, eyeVec);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(screenVAO);
    gl.activeTexture(gl.TEXTURE0);
    gl.viewport(0, 0, bloomWidth, bloomHeight);
    gl.useProgram(blur[0]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, bloomTargets[0].framebuffer);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform2f(uniforms.direction[0], 1.5 / bloomWidth, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.useProgram(blur[1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, bloomTargets[1].framebuffer);
    gl.bindTexture(gl.TEXTURE_2D, bloomTargets[0].texture);
    gl.uniform2f(uniforms.direction[1], 0, 1 / bloomHeight);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(composite);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloomTargets[1].texture);
    const hw = 5.3 * vp[3] - 0.45 * vp[7] + vp[15];
    gl.uniform2f(hole, (5.3 * vp[0] - 0.45 * vp[4] + vp[12]) / hw * 0.5 + 0.5,
      (5.3 * vp[1] - 0.45 * vp[5] + vp[13]) / hw * 0.5 + 0.5);
    const cx = -4.7 * vp[0] + 1.8 * vp[4] + vp[12];
    const cy = -4.7 * vp[1] + 1.8 * vp[5] + vp[13];
    const cw = -4.7 * vp[3] + 1.8 * vp[7] + vp[15];
    gl.uniform3f(uniforms.star, cx / cw * 0.5 + 0.5, cy / cw * 0.5 + 0.5, 2.65 * focalY / cw * canvas.height * 0.5);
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
function createBeachScene({ gl, canvas, compilePrograms, buffer, attribute, cubeBuffer, cubeIndexBuffer: indexBuffer, cubeIndices: indices, multiply }) {
  const lighting = `
    float hash(vec2 p) { return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
    float bell(float x) { return exp(-x*x); }
    // Aim at the illuminated half of the visible disk, including in portrait.
    vec3 lightSource() { return eye+(moonPosition+vec3(21.,26.,0.)-eye)*2.9; }
    vec3 shade() {
      vec3 moonLight=lightSource();
      vec3 towardMoon=normalize(moonLight-center);
      float moonVisible=smoothstep(0.,.55,moonVisibility);
      vec3 c=albedo;
      if(kind==0.) {
        float wet=1.-smoothstep(-.14,.35,center.y);
        float top=max(face.y,0.);
        float pathX=eye.x+(center.z-eye.z)*(moonLight.x-eye.x)/(moonLight.z-eye.z);
        float path=bell((center.x-pathX)/2.6);
        c*=vec3(.65,.84,1.12)*(.19+top*(.13+.14*moonVisible))*(1.-.42*wet);
        c+=vec3(.065,.102,.15)*path*wet*top*moonVisible*(.55+.65*hash(center.xz));
        c*=1.-.48*smoothstep(1.,10.,center.z);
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
        float beachBounce=exp(-max(center.y,0.)*.22);
        // Soften the lighting increase above the resting moon's visibility.
        float cliffVisibility=moonVisibility-.30*max(moonVisibility-.40,0.);
        c=stone*(.11+.08*max(face.y,0.)+cliffVisibility*(beachBounce*(.25+.24*max(face.y,0.))+.58*diffuse));
        c*=vec3(1.22,1.46,1.72)*(.72+.28*smoothstep(-9.,-4.,center.z));
      }
      if(kind==3.) {
        vec3 n=normalize((center-moonPosition)/vec3(1.,1.,.22));
        float sun=max(dot(n,normalize(vec3(1.,.12,.16))),0.);
        c=albedo*vec3(1.46,1.58,1.8)*pow(sun,.38)*(.9+.1*max(face.z,0.));
        c=mix(vec3(.058,.093,.144)*(.72+.28*n.z),c,smoothstep(0.,.11,sun));
      }
      if(kind==4.) c=albedo*(.28+.32*max(face.y,0.));
      if(kind==5.) {
        vec4 screen=vp*vec4(center,1.), horizon=vp*vec4(0.,0.,-1800.,1.);
        vec2 uv=screen.xy/screen.w*.5+.5;
        float altitude=max(0.,uv.y-(horizon.y/horizon.w*.5+.5));
        float twinkle=.83+.17*sin(time*(1.+albedo.r*2.)+center.x);
        c=albedo*twinkle*smoothstep(.01,.47,altitude);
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
    uniform float starScale;
    uniform highp sampler2D obstacles;
    uniform highp sampler2D plankton;
    uniform float lastTrail;
    uniform float bloom;
    uniform vec2 burst;
    uniform vec4 meteor;
    uniform float meteorAge;
    uniform float horizon;
    uniform vec3 reflection;
    out vec3 world;
    flat out vec3 face;
    out vec3 local;
    flat out vec3 litColor;
    flat out vec3 center;
    vec3 albedo;
    const float kind=${type}.;
    const bool simulate=${simulation};
    out vec4 waterShape;
    out vec3 waterSurface;
    out vec3 waterTop;
    out vec3 waterSide;
    out vec3 waterFront;
    flat out float foam;
    flat out float coast;
    flat out float luminescence;
    ${lighting}
    float swell(vec2 p,float t) {
      return sin(p.y*.58-t*.48+.55*sin(p.x*.18)+.20*sin(p.x*.57))*.60
        +sin(p.y*1.47-t*.98+p.x*.11)*.16
        +sin(p.x*2.1+p.y*2.4-t*.63)*.12;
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
      luminescence=0.;
      bool visible=true;
      if(kind==7.) {
        // Each cube and its soft halo share a launch point on the moving swell.
        float id=float(gl_InstanceID/2);
        vec2 seed=vec2(id,burst.y);
        float u=hash(seed+1.), farSea=hash(seed+2.), power=hash(seed+3.);
        float depth=eye.z+10.+82.*farSea*farSea;
        float age=burst.x-1.1*(1.-farSea)-1.35*hash(seed+4.);
        float life=age/(2.1+2.6*power);
        if(age<0.||life>=1.) { gl_Position=vec4(2.,2.,2.,1.); return; }
        p.xz=vec2((2.*u-1.)*depth/vp[0][0],eye.z-depth);
        p.y=swell(p.xz,time-age)-.12;
        p.y+=depth*(.08+.34*power)*life*(1.6-.6*life);
        p.x+=depth*life*(.075*sin(age*1.7+farSea*8.)+.05*(u-.5));
        float size=depth*starScale*(.7+1.8*hash(seed+5.))*(1.15-.65*farSea);
        float light=smoothstep(0.,.18,age)*(1.-smoothstep(.52,1.,life));
        litColor=mix(vec3(.02,.95,.65),vec3(.35,.8,1.),power)*light;
        local=position;
        if(gl_InstanceID%2==0) {
          vec3 sides=step(vec3(0.),eye-p)*2.-1.;
          face=normal*sides;
          gl_Position=vp*vec4(p+position*sides*size,1.);
          litColor*=.65+.55*normal.y+.23*normal.z;
        } else {
          luminescence=1.;
          gl_Position=vp*vec4(p+vec3(position.xy*size*7.,0.),1.);
        }
        return;
      }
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
        float ridge=bell((shore-front)/width);
        float offshore=1.-smoothstep(-12.,-3.,shore);
        float ragged=1.+.20*sin(p.x*4.1+p.z*3.4-time*.8);
        float h=swell(p.xz+vec2(0.,rock.y),time)*mix(.15,1.,offshore)*(1.-coast)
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
          +wet*(.52+.42*bell((washShore-runup)/.60))
          +.85*bell(rock.z/.4)*smoothstep(-.08,.28,h)*(1.-coast);
        if(coast>=1.) foam*=smoothstep(0.,.12,rock.z);
        waterShape=vec4(p,dimensions.y);
        waterSurface=vec3(foam,coast,visible ? 1. : 0.);
        if(visible) {
          center=vec3(p.x,p.y+dimensions.y*data.w*.5,p.z);
          albedo=tint.rgb;
          // Evaluate shared view/moon/fog terms once per column, then shade the 3 visible faces.
          vec3 moonLight=lightSource();
          vec3 towardMoon=normalize(moonLight-center);
          float moonVisible=smoothstep(0.,.55,moonVisibility);
          float distance=eye.z-center.z;
          float pathX=eye.x+(center.z-eye.z)*(moonLight.x-eye.x)/(moonLight.z-eye.z);
          float path=bell((center.x-pathX)/(1.35+distance*.048));
          float viewElevation=normalize(eye-center).y;
          path*=moonVisible*(.32+.68*bell((viewElevation-towardMoon.y)/.17));
          float grain=.55+.45*hash(center.xz);
          float glint=smoothstep(.03,.55,center.y)*grain;
          vec3 glintColor=vec3(.58,.78,1.)*path*(.09+glint);
          float expDist=exp(-distance*.002);
          vec3 eastGlow=vec3(.02,.006,.023)*smoothstep(.08,.74,center.x/distance)*expDist;
          float fog=1.-expDist;
          vec3 horizonRim=vec3(.05,.09,.14)*bell((distance-1800.)/140.)*(.20+.80*path);
          vec3 fogColor=vec3(.014,.032,.061)+vec3(.08,.12,.17)*path;
          float lTop=max(towardMoon.y,0.)*moonVisible;
          float lSide=max(p.x<0. ? towardMoon.x : -towardMoon.x,0.)*moonVisible;
          float lFront=max(towardMoon.z,0.)*moonVisible;
          vec3 baseSide=albedo*.24+glintColor*.18+eastGlow;
          waterTop=(mix(albedo*(.63+.12*lTop)+glintColor+eastGlow,fogColor,fog)+horizonRim)*1.25;
          waterSide=(mix(baseSide+albedo*(.12*lSide),fogColor,fog)+horizonRim)*1.25;
          waterFront=(mix(baseSide+albedo*(.12*lFront),fogColor,fog)+horizonRim)*1.25;
          float spark=hash(center.zx*1.35)*(.87+.13*sin(time*5.+p.x*19.+p.z*17.));
          float colony=smoothstep(.18,.86,sin(p.x*1.4+time*.72)*cos(p.z*1.7-time*.66));
          float glow=foam*colony*.95;
          vec4 clip=vp*vec4(center,1.);
          vec2 uv=clip.xy/clip.w*.5+.5;
          if(reflection.z>0.) {
            vec2 delta=(uv-reflection.xy)*vec2(vp[1][1]/vp[0][0],1.);
            waterTop+=vec3(.09,.14,.21)*reflection.z*grain*bell(delta.x/.013)*bell(delta.y/.036);
          }
          if(time-lastTrail<1.8 && p.z> -110.) {
            // Sample the previous positions of plankton carried toward the beach.
            vec2 drift=vec2(.003*sin(p.z+time),-.007-.003*sin(p.x*2.+time));
            float stamp=texture(plankton,uv).r;
            float age=clamp(time-stamp,0.,1.);
            stamp=texture(plankton,uv-drift*age).r;
            glow+=.48*(1.-smoothstep(0.,1.8,time-stamp));
          }
          luminescence=glow*(.11+.9*smoothstep(.6,.99,spark));
          luminescence+=bloom*(.08+.12*grain+.22*colony+.58*spark*spark)*(1.-.55*coast)*(.58+.42*glint)*expDist;
          waterSurface.z+=luminescence;
        } else {
          waterTop=vec3(0.);
          waterSide=vec3(0.);
          waterFront=vec3(0.);
        }
        gl_Position=vec4(0.);
        return;
      }
      if(kind==1.&&!simulate) {
        p=waterShapeIn.xyz; dimensions.y=waterShapeIn.w;
        foam=waterSurfaceIn.x; coast=waterSurfaceIn.y; visible=waterSurfaceIn.z>.5;
        luminescence=max(0.,waterSurfaceIn.z-1.);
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
      if(kind==4.) p.x+=sin(time*.016+p.z*.02)*16.;
      if(kind==2.||kind==4.) p.x*=framing;
      center=p;
      if(kind==1.) center.y+=dimensions.y*data.w*.5;
      if(kind==5.) {
        // Preserve the voxel shape while preventing subpixel stars on small displays.
        float depth=(vp*vec4(p,1.)).w;
        dimensions*=max(1.,depth*starScale/data.w);
      }
      // Mirror three faces toward the camera instead of submitting hidden faces.
      vec3 sides=step(vec3(0.),eye-p)*2.-1.;
      world=p+position*sides*dimensions*data.w;
      face=normal*sides;
      local=position;
      albedo=tint.rgb;
      if(kind==1.) litColor=normal.y>.5 ? waterTopIn : normal.z>.5 ? waterFrontIn : waterSideIn;
      else litColor=shade();
      gl_Position=visible ? vp*vec4(world,1.) : vec4(2.,2.,2.,1.);
      // Push celestial depth beyond the sea without changing angular size or cube relief.
      if(kind==3.) gl_Position=vp*vec4(eye+(world-eye)*2.9,1.);
      if(kind==4.||kind==5.) gl_Position.z=gl_Position.w*.9999999;
      if(kind==5. && meteorAge>=0.) {
        float tail=float(gl_InstanceID)/40.;
        float t=meteorAge-tail*.16;
        vec2 uv=meteor.xy+t*meteor.zw;
        float heat=(1.-tail)*smoothstep(0.,.09,t)*(1.-smoothstep(.3,.72,t));
        if(t<0.||uv.y<horizon||heat<=0.) { gl_Position=vec4(2.,2.,2.,1.); return; }
        vec2 pixel=vec2(vp[0][0],vp[1][1])*starScale;
        gl_Position=vec4(uv*2.-1.+position.xy*pixel*(.5+heat*.6),.9999998,1.);
        litColor=vec3(.36,.45,.58)*heat;
      }
    }`;
  const fragment = (type, opaque = false) => `#version 300 es
    precision highp float;
    in vec3 world;
    flat in vec3 face;
    in vec3 local;
    flat in vec3 litColor;
    flat in vec3 center;
    const float kind=${type}.;
    flat in float foam;
    flat in float coast;
    flat in float luminescence;
    uniform vec3 moonPosition;
    uniform vec3 eye;
    out vec4 color;
    float hash(vec2 p) { return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
    void main() {
      vec3 c=litColor;
      if(kind==7. && luminescence>0.) {
        color=vec4(c*.22*exp(-dot(local.xy,local.xy)*19.),1.);
        return;
      }
      if(kind==1.) {
        if(coast>=1. || foam>.001) {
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
        c+=vec3(.015,.92,.84)*luminescence*(.52+.48*max(face.y,0.));
      }
      if(kind==3.) {
        // Keep the sea opaque even between the voxel columns beside a rock.
        if((eye+(world-eye)*2.9).y<0.) discard;
      }
      vec3 edges=abs(local)*(1.-abs(face));
      float edge=max(edges.x,max(edges.y,edges.z));
      if(kind!=5.) c*=1.-smoothstep(.43,.50,edge)*(kind==3. ? .015 : .10);
      color=vec4(pow(c,vec3(.78)),1.);
      // Cache exposure to the glowing sea in alpha so the beach needn't be redrawn.
      if(kind==0.) color.a=(.36+.4*max(face.y,0.))*exp(-max(0.,center.z+3.)*.44);
      if(kind==2.) color.a=(.12+.72*max(0.,-face.x*sign(center.x))+.24*max(0.,face.y))*exp(-abs(center.y)*.52);
      if(kind==3.) color.a=0.;
    }`;
  const screenVertex = `#version 300 es
    out vec2 uv;
    void main() {
      vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
      uv=p; gl_Position=vec4(p*2.-1.,0.,1.);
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
      c+=vec3(.24,.39,.61)*exp(-d*16.)+vec3(.036,.07,.13)*exp(-d*4.);
      if(uv.y<horizon) c=vec3(.006,.013,.022);
      // A fine horizon rim separates the celestial silhouette from its reflection.
      c+=vec3(.014,.024,.034)*exp(-abs(uv.y-horizon)*1000.);
      c*=1.-.22*length((uv-.5)*vec2(1.,.8));
      color=vec4(pow(c,vec3(.86)),exp(-altitude*16.));
    }`;
  const restoreFragment = `#version 300 es
    precision highp float;
    in vec2 uv;
    uniform sampler2D staticColor;
    uniform sampler2D staticDepth;
    uniform float bloom;
    out vec4 color;
    void main() {
      color=texture(staticColor,uv);
      color.rgb+=vec3(.003,.118,.109)*color.a*bloom;
      color.a=1.;
      gl_FragDepth=texture(staticDepth,uv).r;
    }`;
  const uniformNames = ["vp", "time", "moonPosition", "moonVisibility", "eye", "framing", "starScale", "obstacles",
    "plankton", "lastTrail", "bloom", "burst", "meteor", "meteorAge", "horizon", "reflection"];
  const programSpecs = [];
  for (let type = 0;type < 7; type++)
    programSpecs.push([vertex(type), fragment(type, type === 1)]);
  programSpecs.push([vertex(1), fragment(1, false)]);
  programSpecs.push([vertex(1, true), `#version 300 es
    precision highp float;
    out vec4 color;
    void main() { color=vec4(0.); }`, ["waterShape", "waterSurface", "waterTop", "waterSide", "waterFront"]]);
  programSpecs.push([screenVertex, skyFragment]);
  programSpecs.push([screenVertex, restoreFragment]);
  programSpecs.push([vertex(7), fragment(7)]);
  const compiled = compilePrograms(programSpecs);
  const wrapMaterial = (shader) => ({
    shader,
    uniforms: Object.fromEntries(uniformNames.map((n) => [n, gl.getUniformLocation(shader, n)]))
  });
  const materials = compiled.slice(0, 7).map(wrapMaterial);
  const washMaterial = wrapMaterial(compiled[7]);
  const waveProgram = compiled[8];
  const waveUniforms = wrapMaterial(waveProgram).uniforms;
  const plankton = gl.createTexture();
  const trail = new Float32Array(256 * 128);
  gl.bindTexture(gl.TEXTURE_2D, plankton);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, 256, 128);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const sky = compiled[9];
  const skyUniforms = Object.fromEntries(["moonScreen", "aspect", "horizon"].map((n) => [n, gl.getUniformLocation(sky, n)]));
  const restoreProgram = compiled[10];
  const restoreBloom = gl.getUniformLocation(restoreProgram, "bloom");
  gl.useProgram(restoreProgram);
  gl.uniform1i(gl.getUniformLocation(restoreProgram, "staticColor"), 1);
  gl.uniform1i(gl.getUniformLocation(restoreProgram, "staticDepth"), 2);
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
  // Growable typed array builder to avoid millions of boxed Array elements & temporary slices.
  function createFloatBuf(initialCap) {
    let buf = new Float32Array(initialCap), len = 0;
    return {
      get length() { return len; },
      get data() { return buf; },
      reset() { len = 0; },
      ensure(extra) {
        if (len + extra <= buf.length) return;
        let cap = buf.length;
        while (cap < len + extra) cap *= 2;
        const next = new Float32Array(cap);
        next.set(buf.subarray(0, len));
        buf = next;
      },
      push11(a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10) {
        if (len + 11 > buf.length) this.ensure(11);
        buf[len] = a0; buf[len + 1] = a1; buf[len + 2] = a2; buf[len + 3] = a3;
        buf[len + 4] = a4; buf[len + 5] = a5; buf[len + 6] = a6; buf[len + 7] = a7;
        buf[len + 8] = a8; buf[len + 9] = a9; buf[len + 10] = a10;
        len += 11;
      },
      push14(a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13) {
        if (len + 14 > buf.length) this.ensure(14);
        buf[len] = a0; buf[len + 1] = a1; buf[len + 2] = a2; buf[len + 3] = a3;
        buf[len + 4] = a4; buf[len + 5] = a5; buf[len + 6] = a6; buf[len + 7] = a7;
        buf[len + 8] = a8; buf[len + 9] = a9; buf[len + 10] = a10; buf[len + 11] = a11;
        buf[len + 12] = a12; buf[len + 13] = a13;
        len += 14;
      },
      append(other) {
        const n = other.length;
        if (!n) return;
        this.ensure(n);
        buf.set(other.data.subarray(0, n), len);
        len += n;
      },
      subarray() { return buf.subarray(0, len); }
    };
  }
  const instanceBuf = createFloatBuf(2900000);
  function block(x, y, z, size, r, g, b, kind, sx = 1, sy = 1, sz = 1) {
    instanceBuf.push11(x, y, z, size, r, g, b, kind, sx, sy, sz);
  }
  // Camera eye.z is at most 16, so sand at z > 16.46 is always behind the camera.
  for (const [near, far, step] of [[16.46, 5.1, 0.24], [5, -10, 0.12], [-10.06, -14.2, 0.24]]) {
    for (let row = 0;near - row * step > far; row++)
      for (let xi = -36 / step;xi <= 36 / step; xi++) {
        const x = xi * step, z = near - row * step;
        const top = sandHeight(x, z);
        const shelter = Math.max(0, sandHeight(x - 0.48, z - 0.48) - top, sandHeight(x, z - step) - top);
        const v = (0.8 + relief(x * 0.4, z * 0.4) * 0.15 + random() * 0.28) * Math.exp(-shelter * 2.2);
        block(x, top - 0.24, z, step, 0.106 * v, 0.105 * v, 0.101 * v, 0, 1.005, 0.48 / step, 1.005);
      }
  }
  for (const [near, far, step] of [[5, -10, 0.12], [-10.06, -35, 0.24], [-35, -95, 0.8], [-95, -260, 2.4], [-260, -1800, 12]]) {
    const sy = Math.max(1, 0.72 / step);
    for (let row = 0;near - row * step > far; row++) {
      const z = near - row * step;
      const width = 32 + Math.abs(z) * 1.08;
      const maxXi = Math.ceil(width / step);
      const deep = z < -15;
      for (let xi = -maxXi;xi <= maxXi; xi++) {
        const x = xi * step;
        // Skip nearshore water blocks permanently inland (shore > 3.2).
        if (!deep && z - shoreline(x) > 3.2)
          continue;
        const v = 0.93 + random() * 0.14;
        block(x, deep ? -20 : sandHeight(x, z), z, step, 0.019 * v, 0.047 * v, 0.076 * v, 1, 1, sy, 1);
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
      block(x, shoreline(x), (i + n - 0.5) / 7, 0.07 + n * 0.08, 0.13, 0.18, 0.22, 6);
    }
  const cliffCols = new Uint16Array(110 * 66);
  for (const side of [-1, 1]) {
    cliffCols.fill(0);
    const size = 0.36;
    for (let zi = 0;zi < 110; zi++)
      for (let xi = 24;xi < 90; xi++) {
        const z = -14 + zi * size, x = xi * size;
        let mass = 0;
        let inside = Math.max(0, 1 - ((x - 25) / 14) ** 2 - ((z - 5) / 17) ** 2);
        mass = Math.max(mass, Math.pow(inside, 0.85) * 18);
        inside = Math.max(0, 1 - ((x - 21) / 9) ** 2 - ((z + 3) / 10) ** 2);
        mass = Math.max(mass, Math.pow(inside, 0.85) * 10.5);
        inside = Math.max(0, 1 - ((x - 13) / 4) ** 2 - ((z + 5) / 5) ** 2);
        mass = Math.max(mass, Math.pow(inside, 0.85) * 1.5);
        const erosion = relief(x * 0.8, z * 0.7) * 1.5 + Math.sin(x * 1.5 + z * 0.4) * 0.65;
        const height = (mass + erosion * Math.min(1, mass / 2)) * (side === 1 ? 0.5 : 1);
        if (height > size)
          cliffCols[zi * 66 + (xi - 24)] = Math.floor(height / size);
      }
    for (let zi = 0;zi < 110; zi++)
      for (let ci = 0;ci < 66; ci++) {
        const height = cliffCols[zi * 66 + ci];
        if (!height)
          continue;
        const xi = ci + 24, x = side * xi * size, z = -14 + zi * size;
        const leftH = ci > 0 ? cliffCols[zi * 66 + ci - 1] : 0;
        const rightH = ci < 65 ? cliffCols[zi * 66 + ci + 1] : 0;
        const backH = zi > 0 ? cliffCols[(zi - 1) * 66 + ci] : 0;
        const frontH = zi < 109 ? cliffCols[(zi + 1) * 66 + ci] : 0;
        const buried = Math.min(leftH, rightH, backH, frontH);
        for (let yi = Math.min(buried, height - 1);yi < height; yi++) {
          const y = -0.2 + yi * size;
          const exposure = 0.65 + 0.35 * Math.min(1, (yi - buried + 1) / 3);
          const v = (0.8 + relief(z * 0.4, y * 0.5) * 0.18 + random() * 0.2) * exposure;
          block(x + (random() - 0.5) * 0.035, y + (random() - 0.5) * 0.035, z + (random() - 0.5) * 0.035, size, 0.078 * v, 0.105 * v, 0.14 * v, 2, 1.1, 1.1, 1.1);
        }
      }
  }
  for (const [cx, cz, r] of [[-12, -11, 1.2], [-10, -16, 0.65], [14, -14, 0.9], [-16, -27, 0.6], [18, -35, 0.8]]) {
    for (let x = -r;x <= r; x += 0.3)
      for (let z = -r;z <= r; z += 0.3) {
        const h = Math.sqrt(Math.max(0, r * r - x * x - z * z)) * 0.65;
        for (let y = -0.1;y < h; y += 0.3) {
          const v = 0.7 + random() * 0.4;
          block(cx + x, y, cz + z, 0.3, 0.1 * v, 0.125 * v, 0.16 * v, 2);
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
      block(x, y, Math.round(z * 0.22 / step) * step, step, 0.72 * v, 0.74 * v, 0.73 * v, 3, 1, 1, 1.4);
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
      block(Math.round(x), Math.round(y), Math.round(z), 0.9 + random() * 0.7, (0.085 + purple * 0.035) * v, 0.1 * v, (0.15 + purple * 0.045) * v, 4);
    }
  }
  for (let i = 0;i < 1000; i++) {
    const x = (random() - 0.5) * 1500, y = 15 + random() * 660, z = -1000;
    const v = 0.1 + Math.pow(random(), 3) * 0.7;
    block(x, y, z, 0.45 + Math.sqrt(v) * 0.75, v * 0.8, v * 0.86, v, 5);
  }
  const instances = instanceBuf.subarray();
  const batches = materials.map((material) => {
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
  const wash = { ...washMaterial, vao: gl.createVertexArray(), count: 0 };
  const motes = { ...wrapMaterial(compiled[11]), vao: gl.createVertexArray() };
  gl.bindVertexArray(motes.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, cubeBuffer);
  attribute(0, 3, 24, 0);
  attribute(1, 3, 24, 12);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  const screenVAO = gl.createVertexArray();
  const staticTarget = { framebuffer: gl.createFramebuffer(), color: gl.createTexture(), depth: gl.createTexture() };
  for (const tex of [staticTarget.color, staticTarget.depth]) {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  let cachedMoonX = NaN, cachedMoonY = NaN, cachedMoonZ = NaN;
  const obstacles = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, obstacles);
  for (const parameter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
    gl.texParameteri(gl.TEXTURE_2D, parameter, gl.NEAREST);
  for (const parameter of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
    gl.texParameteri(gl.TEXTURE_2D, parameter, gl.CLAMP_TO_EDGE);
  // Preallocate obstacle solver buffers and cache the solved field by framing.
  const obsWidth = 600, obsRows = 568, obsStep = 0.12, obsDiag = obsStep * Math.SQRT2;
  const obsField = new Float32Array(obsWidth * obsRows * 3);
  const obsArrival = new Float64Array(obsWidth * obsRows);
  const obsPadded = new Float32Array(obsWidth * obsRows * 3);
  let cachedFraming = NaN, cachedObstacles = null;
  const contactOut = [0, 0, 0];
  function updateObstacles(framing) {
    if (framing === cachedFraming && cachedObstacles)
      return cachedObstacles;
    const width = obsWidth, rows = obsRows, step = obsStep, diagonal = obsDiag;
    const field = obsField, arrival = obsArrival, padded = obsPadded;
    const rockCells = new Map();
    for (let i = 0;i < field.length; i += 3) {
      field[i] = -100;
      field[i + 1] = 0;
      field[i + 2] = 100;
    }
    for (let i = 0;i < instances.length; i += 11) {
      if (instances[i + 7] !== 2)
        continue;
      const x = instances[i] * framing, z = instances[i + 2], size = instances[i + 3];
      const halfX = size * instances[i + 8] * 0.5, halfZ = size * instances[i + 10] * 0.5;
      const top = instances[i + 1] + size * instances[i + 9] * 0.5;
      if (z + halfZ > -15) {
        const bounds = [x - halfX, x + halfX, z - halfZ, z + halfZ];
        const cz0 = Math.floor(bounds[2]), cz1 = Math.floor(bounds[3]);
        const cx0 = Math.floor(bounds[0]), cx1 = Math.floor(bounds[1]);
        for (let cz = cz0;cz <= cz1; cz++)
          for (let cx = cx0;cx <= cx1; cx++) {
            const key = (cz + 100) * 1024 + (cx + 100);
            let list = rockCells.get(key);
            if (!list) {
              list = [];
              rockCells.set(key, list);
            }
            list.push(bounds);
          }
      }
      const left = Math.max(0, Math.floor((x - halfX + 36) / step)), right = Math.min(width - 1, Math.ceil((x + halfX + 36) / step) - 1);
      const back = Math.max(0, Math.floor((z - halfZ + 40) / step)), front = Math.min(rows - 1, Math.ceil((z + halfZ + 40) / step) - 1);
      for (let row = back;row <= front; row++)
        for (let col = left;col <= right; col++) {
          const cell = (row * width + col) * 3;
          if (top > field[cell]) field[cell] = top;
        }
    }
    for (let i = 0;i < arrival.length; i++) {
      const solid = field[i * 3] > -100;
      field[i * 3 + 2] = solid ? 0 : 100;
      arrival[i] = i < width && !solid ? 0 : Infinity;
    }
    const twoStep2 = 2 * step * step;
    for (let pass = 0;pass < 2; pass++)
      for (const [dx, dy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]])
        for (let y = dy === 1 ? 1 : rows - 1;y > 0 && y < rows; y += dy) {
          const rowBase = y * width;
          for (let x = dx === 1 ? 0 : width - 1;x >= 0 && x < width; x += dx) {
            const i = rowBase + x;
            if (field[i * 3] > -100)
              continue;
            const ax = x > 0 ? arrival[i - 1] : Infinity, bx = x < width - 1 ? arrival[i + 1] : Infinity;
            const a = ax < bx ? ax : bx;
            const ay = arrival[i - width], by = y < rows - 1 ? arrival[i + width] : Infinity;
            const b = ay < by ? ay : by;
            const low = a < b ? a : b;
            if (low === Infinity)
              continue;
            const difference = Math.abs(a - b);
            const distance = difference >= step ? low + step : (a + b + Math.sqrt(twoStep2 - difference * difference)) * 0.5;
            if (distance < arrival[i]) arrival[i] = distance;
          }
        }
    for (const direction of [1, -1]) {
      const d3 = direction * 3, dRow = direction * width * 3;
      for (let y = direction === 1 ? 0 : rows - 1;y >= 0 && y < rows; y += direction) {
        const hasPrevY = y - direction >= 0 && y - direction < rows;
        for (let x = direction === 1 ? 0 : width - 1;x >= 0 && x < width; x += direction) {
          const i = (y * width + x) * 3 + 2;
          let d = field[i];
          const previousX = x - direction;
          if (previousX >= 0 && previousX < width) {
            const c = field[i - d3] + step;
            if (c < d) d = c;
          }
          if (hasPrevY) {
            const c = field[i - dRow] + step;
            if (c < d) d = c;
            if (x > 0) {
              const dl = field[i - dRow - 3] + diagonal;
              if (dl < d) d = dl;
            }
            if (x < width - 1) {
              const dr = field[i - dRow + 3] + diagonal;
              if (dr < d) d = dr;
            }
          }
          field[i] = d;
        }
      }
    }
    for (let i = 0;i < arrival.length; i++) {
      const direct = Math.floor(i / width) * step;
      field[i * 3 + 1] = Number.isFinite(arrival[i]) ? Math.min(6, Math.max(0, arrival[i] - direct)) * Math.exp(-field[i * 3 + 2] / 8) : 0;
    }
    padded.set(field);
    for (let row = 1;row < rows - 1; row++)
      for (let col = 1;col < width - 1; col++) {
        const i = (row * width + col) * 3;
        let m = field[i];
        for (let dz = -1;dz <= 1; dz++) {
          const base = i + dz * width * 3;
          const a = field[base - 3], b = field[base], c = field[base + 3];
          if (a > m) m = a;
          if (b > m) m = b;
          if (c > m) m = c;
        }
        padded[i] = m;
      }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, obstacles);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16F, width, rows, 0, gl.RGB, gl.FLOAT, padded);
    function contact(x, z, size) {
      const col = Math.floor((x + 36) / step), row = Math.floor((z + 40) / step);
      if (col < 0 || col >= width || row < 0 || row >= rows) {
        contactOut[0] = -100; contactOut[1] = 0; contactOut[2] = 100;
        return contactOut;
      }
      const i = (row * width + col) * 3;
      let top = field[i];
      if (field[i + 2] < size + step) {
        const left = Math.max(0, Math.floor((x - size * 0.5 + 36) / step)), right = Math.min(width - 1, Math.floor((x + size * 0.5 + 36) / step));
        const back = Math.max(0, Math.floor((z - size * 0.5 + 40) / step)), front = Math.min(rows - 1, Math.floor((z + size * 0.5 + 40) / step));
        for (let y = back;y <= front; y++)
          for (let colX = left;colX <= right; colX++) {
            const v = field[(y * width + colX) * 3];
            if (v > top) top = v;
          }
      }
      contactOut[0] = top; contactOut[1] = field[i + 1]; contactOut[2] = field[i + 2];
      return contactOut;
    }
    const candidates = new Set();
    function clip(x, z, size) {
      let tiles = [[x - size * 0.5, x + size * 0.5, z - size * 0.5, z + size * 0.5]];
      candidates.clear();
      const cz0 = Math.floor(z - size * 0.5), cz1 = Math.floor(z + size * 0.5);
      const cx0 = Math.floor(x - size * 0.5), cx1 = Math.floor(x + size * 0.5);
      for (let cz = cz0;cz <= cz1; cz++)
        for (let cx = cx0;cx <= cx1; cx++) {
          const list = rockCells.get((cz + 100) * 1024 + (cx + 100));
          if (list)
            for (let k = 0;k < list.length; k++)
              candidates.add(list[k]);
        }
      for (const [left, right, back, front] of candidates) {
        const remaining = [];
        for (let t = 0;t < tiles.length; t++) {
          const tile = tiles[t], l = tile[0], r = tile[1], b = tile[2], f = tile[3];
          if (right <= l || left >= r || front <= b || back >= f) {
            remaining.push(tile);
            continue;
          }
          const il = Math.max(l, left), ir = Math.min(r, right), ib = Math.max(b, back), iff = Math.min(f, front);
          if (l < il) remaining.push([l, il, b, f]);
          if (ir < r) remaining.push([ir, r, b, f]);
          if (b < ib) remaining.push([il, ir, b, ib]);
          if (iff < f) remaining.push([il, ir, iff, f]);
        }
        tiles = remaining;
        if (!tiles.length)
          break;
      }
      return tiles;
    }
    cachedFraming = framing;
    cachedObstacles = { contact, clip };
    return cachedObstacles;
  }
  const visibleBufs = batches.map((_, i) => createFloatBuf(i === 1 ? 1500000 : i === 0 ? 900000 : 120000));
  const shoreWashBuf = createFloatBuf(300000);
  const focalY = 1 / Math.tan(52 * Math.PI / 360);
  const pitch = -0.026, cosPitch = Math.cos(pitch), sinPitch = Math.sin(pitch);
  const viewMat = new Float32Array(16), projMat = new Float32Array(16), vpMat = new Float32Array(16);
  const eyeVec = new Float32Array(3), moonPosVec = new Float32Array(3), moonScreenVec = new Float32Array(2);
  function viewProjection(eye, aspect) {
    viewMat[0] = 1; viewMat[1] = 0; viewMat[2] = 0; viewMat[3] = 0;
    viewMat[4] = 0; viewMat[5] = cosPitch; viewMat[6] = -sinPitch; viewMat[7] = 0;
    viewMat[8] = 0; viewMat[9] = sinPitch; viewMat[10] = cosPitch; viewMat[11] = 0;
    viewMat[12] = -eye[0];
    viewMat[13] = -cosPitch * eye[1] - sinPitch * eye[2];
    viewMat[14] = sinPitch * eye[1] - cosPitch * eye[2];
    viewMat[15] = 1;
    const near = 0.1, far = 2200;
    projMat.fill(0);
    projMat[0] = focalY / aspect;
    projMat[5] = focalY;
    projMat[10] = (far + near) / (near - far);
    projMat[11] = -1;
    projMat[14] = 2 * far * near / (near - far);
    return multiply(projMat, viewMat, vpMat);
  }
  function updateBatches(aspect, eye, matrix) {
    const framing = Math.min(1, aspect / 1.5), obs = updateObstacles(framing);
    // Spread the fixed star field across wide skies without enlarging the cubes.
    const starFraming = Math.max(1, aspect / 1.5);
    for (let i = 0;i < visibleBufs.length; i++) visibleBufs[i].reset();
    shoreWashBuf.reset();
    const slope = aspect / focalY;
    const m5 = matrix[5], m7 = matrix[7], m9 = matrix[9], m11 = matrix[11], m13 = matrix[13], m15 = matrix[15];
    const absM5 = Math.abs(m5), absM7 = Math.abs(m7), absM9 = Math.abs(m9), absM11 = Math.abs(m11);
    const eyeZ = eye[2];
    for (let i = 0;i < instances.length; i += 11) {
      const type = instances[i + 7], size = instances[i + 3];
      const rawX = instances[i], rawY = instances[i + 1], z = instances[i + 2];
      const x = rawX * (type === 5 ? starFraming : type === 2 || type === 4 ? framing : 1);
      const sx = instances[i + 8], sy = instances[i + 9], sz = instances[i + 10];
      if (type !== 3 && type !== 6) {
        const radius = size * (sx > sy ? (sx > sz ? sx : sz) : (sy > sz ? sy : sz));
        const depth = eyeZ - z;
        if (depth + radius < 0 || Math.abs(x) > (depth > 0 ? depth : 0) * slope + radius * 2 + 1)
          continue;
        const y = type === 1 ? 0 : rawY;
        const halfY = type === 1 ? 1.6 : size * sy * 0.5;
        const clipY = m5 * y + m9 * z + m13;
        const clipW = m7 * y + m11 * z + m15;
        const margin = (absM5 + absM7) * halfY + (absM9 + absM11) * radius;
        if (Math.abs(clipY) > clipW + margin)
          continue;
      }
      const r = instances[i + 4], g = instances[i + 5], b = instances[i + 6];
      if (type === 1) {
        const shore = z - shoreline(x);
        if (shore > 3.2)
          continue;
        const rock = obs.contact(x, z, size);
        const rx = rock[0], ry = rock[1], rz = rock[2];
        if (z > -15 && rz < size + 0.12) {
          const tiles = obs.clip(x, z, size);
          for (let t = 0;t < tiles.length; t++) {
            const [left, right, back, front] = tiles[t];
            const tx = (left + right) * 0.5, tz = (back + front) * 0.5;
            const dest = tz - shoreline(tx) >= -2.001 ? shoreWashBuf : visibleBufs[1];
            const c = obs.contact(tx, tz, 0);
            dest.push14(tx, sandHeight(tx, tz), tz, size, r, g, b, 1, (right - left) / size, sy, (front - back) / size, -100, c[1], c[2]);
          }
          continue;
        }
        if (rx > 1.6)
          continue;
        const dest = shore >= -2.001 ? shoreWashBuf : visibleBufs[1];
        dest.push14(rawX, rawY, z, size, r, g, b, 1, sx, sy, sz, rx, ry, rz);
      } else if (type === 2 && rawY < 0) {
        const halfX = size * sx * 0.5, halfZ = size * sz * 0.5;
        let bottom = rawY - size * sy * 0.5;
        for (let dx = -1;dx <= 1; dx++)
          for (let dz = -1;dz <= 1; dz++) {
            const s = sandHeight(x + dx * halfX, z + dz * halfZ) - 0.12;
            if (s < bottom) bottom = s;
          }
        const top = rawY + size * sy * 0.5;
        visibleBufs[2].push14(rawX, (top + bottom) * 0.5, z, size, r, g, b, 2, sx, (top - bottom) / size, sz, -100, 0, 100);
      } else {
        visibleBufs[type].push14(type === 5 ? x : rawX, rawY, z, size, r, g, b, type, sx, sy, sz, -100, 0, 100);
      }
    }
    const oceanCount = visibleBufs[1].length / 14;
    visibleBufs[1].append(shoreWashBuf);
    wash.count = shoreWashBuf.length / 14;
    batches.forEach((batch, i) => {
      const sub = visibleBufs[i].subarray();
      batch.count = sub.length / 14;
      gl.bindBuffer(gl.ARRAY_BUFFER, batch.data);
      gl.bufferData(gl.ARRAY_BUFFER, sub, gl.STATIC_DRAW);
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
  let elapsed = 3.5;
  const moonOffset = [0, 0], moonVelocity = [0, 0];
  let lastPointer = null, moonHit = null;
  let cachedAspect = 1, cachedFramingUniform = 1, cachedHorizonY = 0.5;
  let rectLeft = 0, rectTop = 0, rectWidth = 1, rectHeight = 1;
  let lastTrail = -10, trailDirty = false;
  let drawingTime = 0, charge = 0, burstStart = -10;
  let meteor = null, nextMeteor = 19;
  function shoot(x, y, vx, vy) {
    meteor = { x, y, vx, vy, start: elapsed };
    nextMeteor = elapsed + 20 + random() * 22.5;
  }
  function updateSky() {
    if (elapsed >= nextMeteor) {
      const direction = random() < .5 ? 1 : -1;
      const x = .12 + random() * .46;
      shoot(direction > 0 ? x : 1 - x, .77 + random() * .22,
        direction * (.43 + .18 * random()) / cachedAspect, -.22 - .14 * random());
    }
    if (meteor && elapsed - meteor.start >= .88) meteor = null;
    if (meteor) {
      const age = elapsed - meteor.start;
      const altitude = meteor.y + meteor.vy * age - cachedHorizonY;
      const light = altitude > 0 ? Math.max(0, Math.min(1, age / .09, (.72 - age) / .42)) : 0;
      gl.uniform3f(waveUniforms.reflection, meteor.x + meteor.vx * age, cachedHorizonY - altitude * .48, light);
    } else {
      gl.uniform3f(waveUniforms.reflection, 0, 0, 0);
    }
  }
  function stir(x, y, dx, dy) {
    const length = Math.hypot(dx, dy), steps = Math.ceil(length / 5);
    const stepTime = length / steps / (rectHeight * .54);
    const rx = 256 * Math.max(6, rectHeight * .013) / rectWidth;
    const ry = rx * cachedAspect / 2;
    for (let i = 1; i <= steps; i++) {
      const u = (x + dx * i / steps - rectLeft) / rectWidth;
      const v = 1 - (y + dy * i / steps - rectTop) / rectHeight;
      if (v > cachedHorizonY - .025) continue;
      // Intersect the camera ray with sea level to exclude dry sand and headlands.
      const slope = (2 * v - 1) / focalY;
      const depth = -eyeVec[1] / (slope * cosPitch + sinPitch);
      const wx = (2 * u - 1) * depth * cachedAspect / focalY;
      const wz = eyeVec[2] + depth * (slope * sinPitch - cosPitch);
      if (wz > shoreline(wx) + 2 || (wz > -12 && Math.abs(wx) > 11 * cachedFramingUniform)) continue;
      const cx = u * 256, cy = v * 128;
      for (let row = Math.max(0, Math.floor(cy - ry)); row < Math.min(128, cy + ry); row++) {
        for (let col = Math.max(0, Math.floor(cx - rx)); col < Math.min(256, cx + rx); col++) {
          const d = ((col - cx) / rx) ** 2 + ((row - cy) / ry) ** 2;
          if (d < 1) trail[row * 256 + col] = Math.max(trail[row * 256 + col], elapsed - d * 2.5);
        }
      }
      trailDirty = true;
      lastTrail = elapsed;
      drawingTime = Math.min(.08, drawingTime + stepTime);
    }
  }
  function projectY(x, y, z, out) {
    const cx = vpMat[0] * x + vpMat[4] * y + vpMat[8] * z + vpMat[12];
    const cy = vpMat[1] * x + vpMat[5] * y + vpMat[9] * z + vpMat[13];
    const cw = vpMat[3] * x + vpMat[7] * y + vpMat[11] * z + vpMat[15];
    out[0] = cx / cw * 0.5 + 0.5;
    out[1] = cy / cw * 0.5 + 0.5;
  }
  const tmpProj = [0, 0];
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
    if (Math.max(e.clientY, previous.y) > moonHit.horizon)
      stir(previous.x, previous.y, dx, dy);
    else if (e.pointerType === "touch" && !meteor && Math.max(e.clientY, previous.y) < moonHit.horizon - moonHit.radius) {
      const length = Math.sqrt(length2);
      const seconds = Math.max(.008, (e.timeStamp - previous.time) / 1000);
      if (length > rectHeight * seconds * .95) {
        shoot((previous.x - rectLeft) / rectWidth, 1 - (previous.y - rectTop) / rectHeight,
          dx / length * .74 / cachedAspect, -dy / length * .74);
      }
    }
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
    trail.fill(0);
    lastTrail = -10;
    meteor = null;
    cachedAspect = canvas.width / canvas.height;
    cachedFramingUniform = Math.min(1, cachedAspect / 1.5);
    const portrait = Math.max(0, Math.min(1, (1.2 - cachedAspect) / 0.7));
    eyeVec[0] = 0;
    eyeVec[1] = 4.8 - portrait * 1.4;
    eyeVec[2] = 16 - portrait * 8;
    const vp = viewProjection(eyeVec, cachedAspect);
    projectY(0, 0, -1800, tmpProj);
    cachedHorizonY = tmpProj[1];
    const rect = canvas.getBoundingClientRect();
    rectLeft = rect.left; rectTop = rect.top; rectWidth = rect.width; rectHeight = rect.height;
    const vh = Math.max(1, Math.min(canvas.height, rectHeight || innerHeight));
    const starScale = 2.5 / (focalY * vh);
    updateBatches(cachedAspect, eyeVec, vp);
    // Upload static camera/viewport uniforms once per resize.
    for (const mat of [...batches, wash, motes]) {
      gl.useProgram(mat.shader);
      if (mat.uniforms.vp !== null) gl.uniformMatrix4fv(mat.uniforms.vp, false, vp);
      if (mat.uniforms.eye !== null) gl.uniform3fv(mat.uniforms.eye, eyeVec);
      if (mat.uniforms.framing !== null) gl.uniform1f(mat.uniforms.framing, cachedFramingUniform);
      if (mat.uniforms.starScale !== null) gl.uniform1f(mat.uniforms.starScale, starScale);
      if (mat.uniforms.horizon !== null) gl.uniform1f(mat.uniforms.horizon, cachedHorizonY);
      if (mat.uniforms.obstacles !== null) gl.uniform1i(mat.uniforms.obstacles, 0);
    }
    gl.useProgram(waveProgram);
    gl.uniform3fv(waveUniforms.eye, eyeVec);
    gl.uniformMatrix4fv(waveUniforms.vp, false, vp);
    gl.uniform1i(waveUniforms.plankton, 3);
    gl.useProgram(sky);
    gl.uniform1f(skyUniforms.aspect, cachedAspect);
    gl.uniform1f(skyUniforms.horizon, cachedHorizonY);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, staticTarget.color);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, staticTarget.depth);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, canvas.width, canvas.height, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, staticTarget.framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, staticTarget.color, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, staticTarget.depth, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw new Error("Incomplete beach framebuffer");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, obstacles);
    cachedMoonX = NaN;
  }
  function drawBatch(batch, moonVisibility, count = batch.count) {
    if (!count)
      return;
    const u = batch.uniforms;
    gl.useProgram(batch.shader);
    gl.bindVertexArray(batch.vao);
    if (u.time !== null) gl.uniform1f(u.time, elapsed);
    if (u.moonPosition !== null) gl.uniform3fv(u.moonPosition, moonPosVec);
    if (u.moonVisibility !== null) gl.uniform1f(u.moonVisibility, moonVisibility);
    gl.drawElementsInstanced(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0, count);
  }
  function render(dt, animated) {
    elapsed += dt;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, obstacles);
    if (animated && (moonOffset[0] !== 0 || moonOffset[1] !== 0 || moonVelocity[0] !== 0 || moonVelocity[1] !== 0)) {
      const decay = Math.exp(-3.2 * dt), c = Math.cos(8 * dt), s = Math.sin(8 * dt);
      for (let i = 0;i < 2; i++) {
        const x = moonOffset[i], v = moonVelocity[i], b = (v + 3.2 * x) / 8;
        moonOffset[i] = decay * (x * c + b * s);
        moonVelocity[i] = decay * ((8 * b - 3.2 * x) * c - (8 * x + 3.2 * b) * s);
      }
      if (Math.hypot(moonOffset[0], moonOffset[1], moonVelocity[0], moonVelocity[1]) < 0.0001) {
        moonOffset[0] = 0; moonOffset[1] = 0;
        moonVelocity[0] = 0; moonVelocity[1] = 0;
      }
    }
    const mx = -200 * Math.min(1, cachedAspect / 1.65) + moonOffset[0];
    const my = -8 + moonOffset[1];
    const mz = -700;
    const moonChanged = mx !== cachedMoonX || my !== cachedMoonY || mz !== cachedMoonZ;
    moonPosVec[0] = mx; moonPosVec[1] = my; moonPosVec[2] = mz;
    const moonHeight = Math.max(-1, Math.min(1, (my - eyeVec[1] * (1 - 1 / 2.9)) / 52));
    const moonVisibility = (Math.acos(-moonHeight) + moonHeight * Math.sqrt(1 - moonHeight * moonHeight)) / Math.PI;
    if (moonChanged || !moonHit) {
      projectY(mx, my, mz, moonScreenVec);
      projectY(mx, my + 52, mz, tmpProj);
      const radius = (tmpProj[1] - moonScreenVec[1]) * rectHeight;
      moonHit = {
        x: rectLeft + moonScreenVec[0] * rectWidth,
        y: rectTop + (1 - moonScreenVec[1]) * rectHeight,
        radius,
        horizon: rectTop + (1 - cachedHorizonY) * rectHeight,
        height: rectHeight,
        worldPerPixel: 52 / radius
      };
    }
    gl.useProgram(waveProgram);
    gl.bindVertexArray(waveVAO);
    updateSky();
    // Cap progress by time as well as distance, so one fast swipe can't trigger a bloom.
    if (elapsed - burstStart >= 7.2) {
      charge += Math.min(dt, drawingTime) / 5;
      if (elapsed - lastTrail > .32) charge = Math.max(0, charge - dt * .23);
      if (charge >= 1) {
        burstStart = elapsed;
        charge = 0;
      }
    }
    drawingTime = Math.max(0, drawingTime - dt);
    const rise = elapsed - burstStart;
    const bloom = rise < 7.2 ? Math.exp(-rise * 1.3) * (1 + 6 * rise) : charge * charge;
    gl.uniform1f(waveUniforms.bloom, bloom);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, plankton);
    if (trailDirty) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 128, gl.RED, gl.FLOAT, trail);
      trailDirty = false;
    }
    gl.uniform1f(waveUniforms.lastTrail, lastTrail);
    gl.uniform1f(waveUniforms.time, elapsed);
    gl.uniform1f(waveUniforms.moonVisibility, moonVisibility);
    gl.uniform3fv(waveUniforms.moonPosition, moonPosVec);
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
    if (moonChanged) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, staticTarget.framebuffer);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(sky);
      gl.bindVertexArray(screenVAO);
      gl.uniform2fv(skyUniforms.moonScreen, moonScreenVec);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST);
      drawBatch(batches[0], moonVisibility);
      drawBatch(batches[2], moonVisibility);
      drawBatch(batches[3], moonVisibility);
      cachedMoonX = mx; cachedMoonY = my; cachedMoonZ = mz;
    }
    // Restore static color + depth directly into the default framebuffer in one pass.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.ALWAYS);
    gl.depthMask(true);
    gl.useProgram(restoreProgram);
    gl.uniform1f(restoreBloom, bloom);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, staticTarget.color);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, staticTarget.depth);
    gl.bindVertexArray(screenVAO);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthFunc(gl.LESS);
    gl.activeTexture(gl.TEXTURE0);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    drawBatch(batches[4], moonVisibility);
    const stars = batches[5];
    gl.useProgram(stars.shader);
    gl.uniform1f(stars.uniforms.meteorAge, -1);
    drawBatch(stars, moonVisibility);
    if (meteor) {
      gl.uniform4f(stars.uniforms.meteor, meteor.x, meteor.y, meteor.vx, meteor.vy);
      gl.uniform1f(stars.uniforms.meteorAge, elapsed - meteor.start);
      drawBatch(stars, moonVisibility, Math.min(40, stars.count));
    }
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    drawBatch(batches[1], moonVisibility, batches[1].count - wash.count);
    drawBatch(wash, moonVisibility);
    drawBatch(batches[6], moonVisibility);
    if (rise < 7.2) {
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(motes.shader);
      gl.uniform2f(motes.uniforms.burst, rise, Math.floor(burstStart));
      drawBatch(motes, moonVisibility, Math.round(950 * cachedAspect) * 2);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
    }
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
  // Compile and link a batch of programs before querying status to allow parallel shader compilation.
  function compilePrograms(specs) {
    const entries = specs.map(([vs, fs, feedback]) => {
      const v = gl.createShader(gl.VERTEX_SHADER);
      gl.shaderSource(v, vs);
      gl.compileShader(v);
      const f = gl.createShader(gl.FRAGMENT_SHADER);
      gl.shaderSource(f, fs);
      gl.compileShader(f);
      const p = gl.createProgram();
      gl.attachShader(p, v);
      gl.attachShader(p, f);
      if (feedback)
        gl.transformFeedbackVaryings(p, feedback, gl.INTERLEAVED_ATTRIBS);
      gl.linkProgram(p);
      return { p, v, f };
    });
    return entries.map(({ p, v, f }) => {
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        const vLog = gl.getShaderParameter(v, gl.COMPILE_STATUS) ? "" : gl.getShaderInfoLog(v);
        const fLog = gl.getShaderParameter(f, gl.COMPILE_STATUS) ? "" : gl.getShaderInfoLog(f);
        throw new Error(vLog || fLog || gl.getProgramInfoLog(p));
      }
      gl.deleteShader(v);
      gl.deleteShader(f);
      return p;
    });
  }
  function buffer(data) {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data instanceof Float32Array ? data : new Float32Array(data), gl.STATIC_DRAW);
    return b;
  }
  function attribute(index, size, stride, offset, divisor = 0) {
    gl.enableVertexAttribArray(index);
    gl.vertexAttribPointer(index, size, gl.FLOAT, false, stride, offset);
    gl.vertexAttribDivisor(index, divisor);
  }
  function multiply(projection, view, result = new Float32Array(16)) {
    for (let col = 0;col < 4; col++) {
      const c4 = col * 4;
      const v0 = view[c4], v1 = view[c4 + 1], v2 = view[c4 + 2], v3 = view[c4 + 3];
      for (let row = 0;row < 4; row++) {
        result[c4 + row] = projection[row] * v0 + projection[4 + row] * v1 + projection[8 + row] * v2 + projection[12 + row] * v3;
      }
    }
    return result;
  }
  // 12-vertex cube for space (avoids flat-varying provoking-vertex overhead in ANGLE/D3D11)
  // and 7-vertex flat-provoking cube for beach (where flat varyings are already active).
  const spaceCube = [], spaceCubeIndices = [];
  const faces = [
    [[1, 0, 0], [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]]],
    [[0, 1, 0], [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]]],
    [[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]]
  ];
  for (const [normal, corners] of faces) {
    const base = spaceCube.length / 6;
    for (const corner of corners)
      spaceCube.push(corner[0] * 0.5, corner[1] * 0.5, corner[2] * 0.5, normal[0], normal[1], normal[2]);
    spaceCubeIndices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const spaceCubeBuffer = buffer(spaceCube), spaceCubeIndexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, spaceCubeIndexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(spaceCubeIndices), gl.STATIC_DRAW);
  const flatCube = [
    0.5, -0.5, -0.5, 1, 0, 0, // 0: +X provoking corner
    -0.5, 0.5, -0.5, 0, 1, 0, // 1: +Y provoking corner
    -0.5, -0.5, 0.5, 0, 0, 1, // 2: +Z provoking corner
    0.5, 0.5, -0.5, 0, 0, 0,  // 3: shared X/Y
    0.5, 0.5, 0.5, 0, 0, 0,   // 4: shared X/Y/Z
    0.5, -0.5, 0.5, 0, 0, 0,  // 5: shared X/Z
    -0.5, 0.5, 0.5, 0, 0, 0   // 6: shared Y/Z
  ];
  const flatCubeIndices = [
    3, 4, 0, 4, 5, 0, // +X face (provoking vertex 0)
    6, 4, 1, 4, 3, 1, // +Y face (provoking vertex 1)
    5, 4, 2, 4, 6, 2  // +Z face (provoking vertex 2)
  ];
  const flatCubeBuffer = buffer(flatCube), flatCubeIndexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, flatCubeIndexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(flatCubeIndices), gl.STATIC_DRAW);
  const spaceShared = { gl, canvas, compilePrograms, buffer, attribute, cubeBuffer: spaceCubeBuffer, cubeIndexBuffer: spaceCubeIndexBuffer, cubeIndices: spaceCubeIndices, multiply };
  const beachShared = { gl, canvas, compilePrograms, buffer, attribute, cubeBuffer: flatCubeBuffer, cubeIndexBuffer: flatCubeIndexBuffer, cubeIndices: flatCubeIndices, multiply };
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const staticBackground = document.querySelector("#static-background");
  const choices = document.querySelectorAll('input[name="scene"]');
  const today = new Date();
  const date = (today.getMonth() + 1) * 100 + today.getDate();
  const christmasSeason = date >= 1222 || date <= 115;
  let backgroundPreference = null, selected = christmasSeason ? "christmas" : "space";
  try {
    const saved = localStorage.getItem("static-background");
    if (saved === "true" || saved === "false")
      backgroundPreference = saved === "true";
    const savedScene = localStorage.getItem("background-scene");
    if (christmasSeason && localStorage.getItem("seen-christmas-scene") !== "1") {
      localStorage.setItem("seen-christmas-scene", "1");
      localStorage.removeItem("background-scene");
      selected = "christmas";
    } else if (Array.from(choices).some(input => input.value === savedScene)) {
      selected = savedScene;
    }
  } catch {}
  staticBackground.checked = backgroundPreference ?? motion.matches;
  let paused = staticBackground.checked, frame = null, previous = null, nextRender = 0, resizeFrame = null;
  const scenes = {}, sceneSizes = {};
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
  function resize(force = false) {
    if (gl.isContextLost())
      return;
    scene.resetPointer();
    // Keep each scene's existing pixel budget, independent of refresh rate.
    const ratio = selected === "beach" ? Math.min(devicePixelRatio || 1, 2, Math.sqrt(1200000 / (innerWidth * innerHeight))) : Math.min(devicePixelRatio || 1, 1.5, 1920 / innerWidth);
    const width = Math.round(innerWidth * ratio);
    const height = Math.round(innerHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const prev = sceneSizes[selected];
    if (force || !prev || prev.width !== width || prev.height !== height || prev.innerW !== innerWidth || prev.innerH !== innerHeight) {
      gl.activeTexture(gl.TEXTURE0);
      scene.resize();
      sceneSizes[selected] = { width, height, innerW: innerWidth, innerH: innerHeight };
    }
    requestFrame();
  }
  function scheduleResize() {
    if (resizeFrame !== null)
      return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = null;
      resize();
    });
  }
  function selectScene(value) {
    suspend();
    selected = value;
    // Build lazily and reuse resources; switches never add another animation loop.
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(null);
    scene = scenes[value] ??= value === "christmas" ? createChristmasScene(spaceShared) :
      value === "beach" ? createBeachScene(beachShared) : createSpaceScene(spaceShared);
    document.documentElement.dataset.scene = value;
    choices.forEach((input) => {
      input.checked = input.value === value;
    });
    const beach = value === "beach";
    canvas.setAttribute("aria-label", value === "christmas" ? "A glowing Christmas tree above a snowy village. Move through the snow or brush the branches for five seconds to invite the gnomes to dance. Press Space to pause." : beach ? "A moonlit voxel beach with breaking waves. Move your pointer or swipe across the moon to bob it. Press Space to pause." : "A golden voxel star feeding a black hole's rotating accretion disk, with faint voxel galaxies and nebulae in the distance. Move your pointer or swipe to disturb the stream. Press Space to pause.");
    document.querySelector('meta[name="theme-color"]').content = beach ? "#050a14" : "#030305";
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
  window.addEventListener("resize", scheduleResize);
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
