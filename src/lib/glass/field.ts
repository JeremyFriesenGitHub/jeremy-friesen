/**
 * The background: an endless stack of satin sheets under two raking lights,
 * cool from the upper left and copper from the upper right. Each sheet
 * starts at one crisp crest, falls off softly below it and covers the sheet
 * above. The crisp edges are what makes the glass read as glass: a bend only
 * shows on something with a shape.
 *
 * No noise and no textures. Every crest is a sum of travelling sines, so its
 * slope is known exactly, edge distances come out in CSS pixels, and the
 * antialiasing needs no screen-space derivatives.
 *
 * `edge` is how far the nearest crisp edge is, in CSS pixels. Away from them
 * all is soft and can be drawn small (see REFINE_FRAG).
 *
 * Copy sits straight on it, so its brightness is bounded. The smoke tests
 * measure the text. After changing it, run `npm run still`.
 *
 * GLSL for FIELD_FRAG in shaders.ts, which declares the uniforms.
 */
export const FIELD = `
float sq(float x){return x*x;}
// A cheap sin(2 pi u), for constants that only vary from sheet to sheet.
float tri(float u){return 1.0-4.0*abs(fract(u+0.25)-0.5);}

// Overlapping eases rather than straight segments: no bands at the stops.
vec3 ramp(float v,vec3 a,vec3 b,vec3 c,vec3 d){
  return mix(mix(mix(a,b,smoothstep(-0.04,0.44,v)),c,smoothstep(0.20,0.76,v)),d,smoothstep(0.60,1.08,v));
}

vec3 field(vec2 px,out float edge){
  edge=1e3;
  bool dark=u_dark>0.5;
  float t=u_t;
  float size=clamp(min(u_res.x,u_res.y)/900.0,0.62,1.35);
  float unit=215.0*size;               // CSS px from one sheet to the next
  vec2 v=(px-0.5*u_res)/unit;

  // Lay the stack on a diagonal, then bend all of it into long S-curves.
  // (x, y) is the place in the stack; gx and gy are their gradients.
  vec2 r=vec2(0.906*v.x-0.423*v.y,0.423*v.x+0.906*v.y);
  float a=r.y*0.52+0.6;
  float x=r.x+0.40*sin(a);
  vec2 gx=vec2(1.0,0.40*0.52*cos(a));
  float b=x*0.46+0.9;
  float y=r.y+0.80*sin(b)+t*0.055;
  vec2 gy=vec2(0.0,1.0)+0.80*0.46*cos(b)*gx;

  // Tone ramps, shade to light: one for the cool light, one for the warm.
  vec3 c0,c1,c2,c3,w0,w1,w2,w3;
  if(dark){
    c0=vec3(0.012,0.022,0.070);c1=vec3(0.026,0.082,0.265);c2=vec3(0.115,0.355,0.840);c3=vec3(0.760,0.900,1.0);
    w0=vec3(0.036,0.024,0.040);w1=vec3(0.330,0.105,0.075);w2=vec3(0.960,0.455,0.200);w3=vec3(1.0,0.880,0.700);
  }else{
    c0=vec3(0.385,0.580,0.930);c1=vec3(0.610,0.780,0.990);c2=vec3(0.910,0.955,1.0);c3=vec3(1.0);
    w0=vec3(0.950,0.690,0.570);w1=vec3(1.0,0.760,0.590);w2=vec3(1.0,0.880,0.760);w3=vec3(1.0,0.985,0.960);
  }

  // Front to back. A crest strays under 0.845 from its place and a sheet is
  // opaque one unit in, so five sheets are always enough and none pops in.
  // Most pixels are done after two or three.
  vec3 col=vec3(0.0);
  float through=1.0;                   // how much still shows behind
  float light=1.0;                     // what the sheets in front let through
  float n=floor(y);
  for(int k=2;k>=-2;k--){
    float i=n+float(k);
    vec3 u=fract(i*vec3(0.618034,0.754878,0.569840)+vec3(0.13,0.47,0.81));
    vec3 h=u*6.2832;

    // The crest: three waves running the same way, each sheet at its pace.
    vec3 freq=vec3(0.60,1.23,2.31);
    vec3 amp=vec3(0.50,0.27,0.075);
    vec3 th=x*freq+h+t*(0.72+0.56*fract(i*0.414214))*vec3(0.075,0.225,0.40);
    float d=y-i-dot(amp,sin(th));      // depth below the crest, in units
    vec2 g=gy-dot(amp*freq,cos(th))*gx;
    float slope=length(g);
    float dp=d*unit/slope;             // the same in CSS px
    edge=min(edge,abs(dp));
    if(dp<-110.0*size)continue;
    float cover=clamp(dp*u_scale+0.5,0.0,1.0);

    if(cover>0.0){
      d=max(d,0.0);
      dp=max(dp,0.0);

      // How much the crest here turns to each light.
      vec2 to=-g/slope;
      float cool=smoothstep(-0.3,1.0,dot(to,vec2(-0.62,-0.78)));
      float warm=smoothstep(0.22,0.94,dot(to,vec2(0.70,-0.71)))*(0.55+0.45*tri(u.z));
      float lit=cool+warm-cool*warm;

      // Pleats: soft one-sided folds that open and close along the sheet.
      const float PLEAT=0.80;
      float pa=x*0.83+h.y+t*0.13;
      float e=d-0.58-0.24*sin(pa);
      float m=floor(e/PLEAT);
      e-=m*PLEAT;
      float fold=unit/length(g-0.24*0.83*cos(pa)*gx);
      if(m>-0.5)edge=min(edge,e*fold);
      if(m>-1.5)edge=min(edge,(PLEAT-e)*fold);
      float crisp=clamp(e*fold*u_scale,0.0,1.0);
      float phase=x*0.47+h.z-t*0.05+m*2.1;
      vec2 open=0.30+0.70*smoothstep(-0.5,0.8,sin(phase+vec2(0.0,2.1)));
      e/=PLEAT;
      float pleat=(m<0.0?0.0:open.x*mix(-0.45,sq(1.0-e),crisp))-(m<-1.0?0.0:0.45*open.y*sq(sq(e)));

      // The crest's roll: its width and its sheen breathe along the sheet.
      float roll=0.5+0.5*sin(x*0.9+h.y+t*0.11);
      float sheen=exp(-sq((d-0.05-0.16*roll)/(0.032+0.070*roll)));
      float tone=0.13
        +(0.15+0.40*lit)*exp(-d*(3.2-1.7*roll))
        +0.25*lit*sheen
        +(0.16+0.18*lit)*pleat
        +(0.03+0.08*sin(d*4.2-x*1.1+h.x+t*0.17))*smoothstep(0.0,0.5,d)
        +0.06*smoothstep(0.6,1.6,d);
      // Some sheets lead and some stay quiet.
      tone*=(dark?0.97:1.08)+0.17*tri(u.y*2.0+0.16);
      // Broad sheens stay dim enough for white text.
      if(dark){
        tone=tone*1.12-0.045;
        tone-=0.45*max(tone-0.56,0.0);
      }
      // The lit edge itself: a hairline and a faint bloom under it.
      tone+=(0.12+0.85*lit)*exp(-dp/1.1)+0.13*lit/(1.0+sq(dp*0.14/size));
      // Threads woven along it, finer and fainter the further down.
      float along=0.5+0.5*sin(x*1.7+h.z+t*0.09);
      for(int j=1;j<=4;j++){
        float at=float(j)*(3.0+4.5*along)*size;
        tone+=0.20*lit*along*exp(-sq((dp-at)/0.75))/float(j);
        if(lit*along>0.06)edge=min(edge,abs(dp-at));
      }

      // Copper only near crests that face it. Where cool turns into warm the
      // colour goes through pewter or pearl, not mauve.
      float copper=smoothstep(0.10,0.78,warm*1.35*exp(-d*1.6));
      float between=4.0*copper*(1.0-copper);
      vec3 satin=ramp(tone,mix(c0,w0,copper),mix(c1,w1,copper),mix(c2,w2,copper),mix(c3,w3,copper));
      satin=dark
        ?mix(satin,dot(satin,vec3(0.25,0.55,0.20))*vec3(1.10,0.98,1.04),0.45*between)
        :mix(satin,mix(vec3(0.800,0.840,0.900),vec3(1.0,0.990,0.975),smoothstep(0.0,0.7,tone)),0.75*between);

      // In light, shade gains colour rather than turning grey.
      satin=dark?satin*light:mix(satin*satin*vec3(0.80,0.84,0.92),satin,light);
      // Thin at the crest, so one sheet shows through another there.
      float alpha=cover*mix(0.66,1.0,smoothstep(0.0,1.0,d));
      col+=through*alpha*satin;
      through*=1.0-alpha;
      if(through<0.004)break;
    }

    // Its shadow on the sheets behind: a tight contact and a wide soft part.
    float up=min(dp,0.0)/size;
    light*=1.0-(1.0-cover)*(0.38*exp(up/9.0)+0.34*sq(1.0+up/110.0));
  }
  return col/(1.0-through);
}
`;
