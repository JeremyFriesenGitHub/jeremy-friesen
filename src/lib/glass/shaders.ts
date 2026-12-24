import { FIELD } from "./field";

/**
 * The scene's shader programs (scene.ts). Positions are CSS pixels with y
 * down: from the page's top for the background, which runs on as the page
 * does, and from the sheet's top for the panes.
 */

/** Most ripples alive at once. */
export const MAX_DROPS = 6;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
`;

export const FULL_VERT = `#version 300 es
layout(location=0) in vec2 a_pos;
void main(){gl_Position=vec4(a_pos*2.0-1.0,0.0,1.0);}
`;

const BACKDROP = `${HEAD}
out vec4 o_col;
uniform vec2 u_res;      // viewport
uniform float u_t;       // seconds
uniform float u_dark;    // 1 dark, 0 light
uniform float u_scale;   // buffer pixels per CSS pixel
uniform float u_top;     // y of the target's top edge
uniform vec2 u_size;     // the target, in CSS pixels
uniform vec2 u_out;      // and in its own
uniform int u_count;
uniform vec4 u_drops[${MAX_DROPS}]; // x, y, ring radius, push
${FIELD}
// The background at a pixel of the target, pushed about by the ripples.
vec3 backdrop(out float edge){
  vec2 px=gl_FragCoord.xy/u_out*u_size;
  px.y=u_top+u_size.y-px.y;
  vec2 push=vec2(0.0);
  for(int i=0;i<${MAX_DROPS};i++){
    if(i>=u_count)break;
    vec4 d=u_drops[i];
    vec2 v=px-d.xy;
    float r=length(v)+0.001;
    float x=(r-d.z)/44.0;
    push+=v/r*sin(x*2.2)*exp(-x*x)*d.w;
  }
  return field(px+push,edge);
}
// Under one 8-bit step of dither hides banding in the slow gradients.
vec3 dither(){
  return vec3((fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))))-0.5)/255.0);
}
const float FAR=16.0;    // edges further off than this all count the same
`;

/** The background drawn small, with the distance to its nearest edge. */
export const FIELD_FRAG = `${BACKDROP}
void main(){
  float edge;
  vec3 col=backdrop(edge);
  o_col=vec4(col+dither(),edge/FAR);
}
`;

/**
 * The background at full size. The silk is soft but for the edges of its
 * folds, so the small picture, enlarged, will do for most of it. Only the
 * pixels near an edge, about one in five, are worked out anew: as crisp as
 * drawing it all, for a fraction of the work.
 */
export const REFINE_FRAG = `${BACKDROP}
uniform sampler2D u_tex;
uniform float u_near;    // how near an edge is, in CSS pixels
void main(){
  vec4 c=textureLod(u_tex,gl_FragCoord.xy/u_out,0.0);
  float exact=1.0-smoothstep(0.75*u_near,u_near,c.a*FAR);
  vec3 col=c.rgb;
  if(exact>0.0){
    float edge;
    col=mix(col,backdrop(edge),exact);
  }
  o_col=vec4(col+dither(),1.0);
}
`;

/** One direction of a Gaussian: the frost. */
export const BLUR_FRAG = `${HEAD}
out vec4 o_col;
uniform sampler2D u_tex;
uniform vec2 u_out;
uniform vec2 u_step;
void main(){
  vec2 uv=gl_FragCoord.xy/u_out;
  vec3 s=textureLod(u_tex,uv,0.0).rgb*0.2006;
  float w[5]=float[5](0.1770,0.1216,0.0651,0.0271,0.0088);
  for(int i=0;i<5;i++){
    vec2 at=u_step*float(i+1);
    s+=(textureLod(u_tex,uv+at,0.0).rgb+textureLod(u_tex,uv-at,0.0).rgb)*w[i];
  }
  o_col=vec4(s,1.0);
}
`;

/** Puts the background on the sheet. */
export const COPY_FRAG = `${HEAD}
out vec4 o_col;
uniform sampler2D u_tex;
uniform vec2 u_out;
void main(){o_col=vec4(textureLod(u_tex,gl_FragCoord.xy/u_out,0.0).rgb,1.0);}
`;

/** One pane: a quad a little larger than the element, turned with it. */
export const PANE_VERT = `#version 300 es
layout(location=0) in vec2 a_pos;
uniform vec4 u_box;   // centre x, y, half width, half height (canvas px)
uniform vec2 u_rot;   // cos, sin
uniform vec2 u_size;  // the canvas
uniform float u_pad;  // how much larger
out vec2 v_local;
out vec2 v_px;
void main(){
  v_local=(a_pos*2.0-1.0)*(u_box.zw+u_pad);
  v_px=u_box.xy+vec2(v_local.x*u_rot.x-v_local.y*u_rot.y,v_local.x*u_rot.y+v_local.y*u_rot.x);
  vec2 n=v_px/u_size*2.0-1.0;
  gl_Position=vec4(n.x,-n.y,0.0,1.0);
}
`;

/** How far a card's shadow is drawn past the card, in CSS px. */
export const SHADOW_REACH = 100;
/** And that of a small pane, which draws its own. */
export const BEAD_REACH = 14;

/**
 * A card's drop shadow, the CSS one of globals.css (0 28px 64px -28px): a
 * blurred box is a product of two soft steps. Drawn here because a page of
 * wide blurred shadows is slow for a phone to paint as it scrolls.
 */
export const SHADOW_FRAG = `${HEAD}
in vec2 v_local;
in vec2 v_px;
out vec4 o_col;
uniform vec4 u_box;
uniform vec2 u_size;
uniform float u_alpha;
uniform float u_dark;
uniform sampler2D u_frost;
// The integral of a Gaussian of deviation 1, near enough for a shadow.
vec2 soft(vec2 x){return 1.0/(1.0+exp(-1.7*x));}
float blurred(vec2 p,vec2 hs,float wide){
  vec2 s=soft((p+hs)/wide)-soft((p-hs)/wide);
  return s.x*s.y;
}
void main(){
  vec2 hs=u_box.zw;
  float a=blurred(v_local-vec2(0.0,28.0),max(hs-28.0,0.0),32.0)*(u_dark>0.5?0.62:0.34);
  a=max(a,blurred(v_local-vec2(0.0,5.0),hs-3.0,6.0)*(u_dark>0.5?0.42:0.20))*u_alpha;
  vec3 col=u_dark>0.5?vec3(0.0,0.002,0.012):vec3(0.094,0.173,0.431);
  // The light that the slab lets through and gathers falls below it.
  vec2 q=(v_local-vec2(hs.x*0.10,hs.y+5.0))/vec2(hs.x*0.55,13.0);
  float pool=exp(-dot(q,q))*u_alpha;
  vec2 from=vec2(v_px.x,v_px.y-54.0);
  vec3 light=textureLod(u_frost,vec2(from.x,u_size.y-from.y)/u_size,0.0).rgb;
  light=max(light*(u_dark>0.5?1.7:0.55)+(u_dark>0.5?vec3(0.02,0.05,0.12):vec3(0.35)),0.0)*pool*(u_dark>0.5?0.55:0.22);
  o_col=vec4(col*a+light,a);
}
`;

/**
 * The glass itself. Each pane is a slab with a rounded edge: the dome's
 * slope gives a normal, the normal bends the view (one bend per colour, so
 * the rim splits light), and the flat face shows the background frosted.
 */
export const PANE_FRAG = `${HEAD}
in vec2 v_local;
in vec2 v_px;
out vec4 o_col;
uniform vec4 u_box;
uniform vec2 u_rot;
uniform vec2 u_size;
uniform float u_radius;
uniform float u_alpha;
uniform float u_dark;
uniform float u_pad;     // how much larger the quad is than the pane
uniform float u_px;      // CSS pixels per buffer pixel
uniform float u_solid;   // 1 when the visitor asked for calmer glass
uniform float u_frosty;  // how much of the face is frosted
uniform float u_clear;   // 1 if it carries no copy, so it may be any brightness
uniform float u_focus;   // 1 while it holds the keyboard's focus
uniform vec3 u_mouse;    // x, y (canvas px), presence
uniform sampler2D u_sharp;
uniform sampler2D u_frost;

const vec3 LUM=vec3(0.2126,0.7152,0.0722);
const int BANDS=9;

float sq(float x){return x*x;}
vec2 at(vec2 px){return vec2(px.x,u_size.y-px.y)/u_size;}
vec2 turn(vec2 v){return vec2(v.x*u_rot.x-v.y*u_rot.y,v.x*u_rot.y+v.y*u_rot.x);}
vec3 linear(vec3 c){return pow(max(c,0.0),vec3(2.2));}

// How far outside a rounded box a point is; inside is negative.
float box(vec2 p){
  vec2 e=abs(p)-u_box.zw+u_radius;
  return min(max(e.x,e.y),0.0)+length(max(e,0.0))-u_radius;
}

// Copy sits on the face only (every panel's padding is wider than this), so
// the face is held to a brightness on which the text colours of globals.css
// keep 7:1, whatever passes behind it (--muted-foreground and
// --primary-strong are the closest to the line). The rim is free to flare.
vec3 readable(vec3 l,float face){
  l=clamp(l,0.0,1.0);
  float lum=dot(l,LUM);
  if(u_dark>0.5){
    const float KNEE=0.034,ROOM=0.022;
    float held=lum>KNEE?(KNEE+ROOM*(1.0-exp(-(lum-KNEE)/ROOM)))/lum:1.0;
    return l*mix(1.0,held,face);
  }
  const float FLOOR=0.55;
  float lift=lum<FLOOR?(FLOOR-lum)/(1.0-lum):0.0;
  return mix(l,vec3(1.0),lift*face);
}

void main(){
  vec2 p=v_local,hs=u_box.zw;
  float small=min(hs.x,hs.y);
  float sd=box(p);
  float cover=clamp(0.5-sd/u_px,0.0,1.0);

  // A small pane floats just over what is behind it and has its own shadow.
  float shade=0.0;
  if(u_pad>4.0&&cover<1.0){
    float drop=min(small*0.20,4.0),wide=min(small*0.30,u_pad-drop);
    shade=1.0-smoothstep(-wide,wide,box(p-drop*u_rot.yx));
    shade*=shade*(u_dark>0.5?0.55:0.26)*u_alpha*(1.0-cover);
  }
  vec4 under=vec4((u_dark>0.5?vec3(0.0,0.004,0.02):vec3(0.094,0.173,0.431))*shade,shade);
  if(cover<=0.0){o_col=under;return;}

  // Which way is out, and how far in from the edge.
  vec2 e=abs(p)-hs+u_radius,c=max(e,0.0);
  float corner=length(c);

  vec2 g=corner>0.0?c/corner:(e.x>e.y?vec2(1.0,0.0):vec2(0.0,1.0));
  vec2 away=turn(g*vec2(p.x<0.0?-1.0:1.0,p.y<0.0?-1.0:1.0));
  float d=max(-sd,0.0);

  // The slab: a squircle dome over its outer bezel pixels, then flat. It
  // swells to its full thickness as the pane fades in.
  float bezel=min(24.0,small*0.62);
  float grown=u_alpha*u_alpha*(3.0-2.0*u_alpha);
  float thick=min(64.0,small*1.3)*mix(0.35,1.0,grown);
  float t=clamp(d/bezel,0.0,1.0);
  float k=1.0-t,k3=k*k*k;
  float dome=pow(max(1.0-k3*k,1e-4),0.25);
  float slope=min(k3/(dome*dome*dome),9.0)*(thick/bezel)*0.62;
  vec3 n=normalize(vec3(away*slope,1.0));

  // The whole pane magnifies a touch, and bulges under the pointer.
  vec2 m=u_mouse.xy-v_px;
  float bulge=u_mouse.z*exp(-dot(m,m)/16200.0);
  vec2 q=v_px-turn(p)*0.045+m*0.34*bulge;

  // What shows through it. The rim bends the view, each colour a little
  // more than the last, and stays clear; the face is frosted.
  vec3 sharp,frost;
  if(t<1.0){
    float depth=thick*(0.55+0.45*dome);
    vec3 sum=vec3(0.0),all=vec3(0.0);
    for(int i=0;i<BANDS;i++){
      float x=float(i)/float(BANDS-1);
      vec3 r=refract(vec3(0.0,0.0,-1.0),n,1.0/mix(1.42,1.62,x));
      vec3 w=vec3(max(1.0-2.0*x,0.0),1.0-abs(2.0*x-1.0),max(2.0*x-1.0,0.0));
      sum+=w*textureLod(u_sharp,at(q+r.xy/max(-r.z,0.2)*depth),0.0).rgb;
      all+=w;
    }
    sharp=linear(sum/all);
    vec3 r=refract(vec3(0.0,0.0,-1.0),n,1.0/1.52);
    frost=linear(textureLod(u_frost,at(q+r.xy/max(-r.z,0.2)*depth),0.0).rgb);
  }else{
    sharp=linear(textureLod(u_sharp,at(q),0.0).rgb);
    frost=linear(textureLod(u_frost,at(q),0.0).rgb);
  }
  vec3 l=mix(sharp,frost,u_frosty*smoothstep(0.30,0.95,t));

  float face=smoothstep(min(4.0,small*0.10),min(11.0,small*0.30),d)*(1.0-u_clear);
  float lum=dot(l,LUM);
  l=max(mix(vec3(lum),l,1.45),0.0);
  float across=(p.x/hs.x*0.35+p.y/hs.y)/1.35;       // -1 top left, 1 bottom right
  if(u_dark>0.5){
    l=l*1.35+vec3(0.0050,0.0085,0.0190)+vec3(0.010,0.014,0.024)*sq(max(-across,0.0));
    l=mix(l,vec3(0.0065,0.0075,0.0125),0.9*u_solid);
  }else{
    l=mix(l,vec3(1.0),mix(0.26+0.16*sq(max(-across,0.0)),0.92,u_solid));
  }
  l=readable(l,face);

  // Light, on the rounded edge only: the face looks straight up, past it all.
  // The key comes from the top left, a softer one from across, and the
  // pointer carries a lamp of its own just above the glass.
  if(t<1.0){
    const vec2 SUN=vec2(-0.62,-0.785);
    const vec3 EYE=vec3(0.0,0.0,1.0);
    float facing=dot(away,SUN);
    float near=max(facing,0.0),far=max(-facing,0.0);
    float s1=max(dot(n,normalize(normalize(vec3(SUN,0.75))+EYE)),0.0);
    float s2=max(dot(n,normalize(normalize(vec3(-SUN,0.75))+EYE)),0.0);
    float s3=max(dot(n,normalize(normalize(vec3(m,90.0))+EYE)),0.0);
    float by=max(u_mouse.z*exp(-dot(m,m)/26000.0),u_focus);

    // The rim mirrors the room: more at a glancing angle.
    float fresnel=0.03+0.97*pow(max(1.0-n.z,0.0),3.0);
    vec3 room=linear(textureLod(u_frost,at(v_px+away*(30.0+90.0*k)),0.0).rgb);

    // A hairline where the edge itself faces the light.
    float line=1.0-smoothstep(0.35*max(u_px,0.5),1.0+max(u_px,0.5),d);
    float edge=0.10+0.95*pow(near,1.6)+0.60*pow(far,2.2)+0.8*by;
    // Light that went in at the near side gathers inside the far one.
    float pool=pow(k,1.6)*(0.9*pow(far,1.5)+0.35*near*near+0.5*by);

    float shine=k*(0.85*pow(s1,90.0)+0.22*pow(s1,14.0)*k+0.40*pow(s2,90.0)+0.9*by*pow(s3,40.0)*k);
    if(u_dark>0.5){
      vec3 glow=max(frost*3.0,vec3(0.05,0.09,0.20));
      l+=fresnel*room*1.6*k+pool*glow*0.9+vec3(0.90,0.95,1.0)*(shine*0.55+line*edge*0.80);
    }else{
      float groove=max(exp(-sq((t-0.62)/0.26))-0.118,0.0);
      l*=1.0-vec3(0.13,0.09,0.03)*groove*(1.0-0.7*near);
      l=mix(l,vec3(1.0),clamp(shine+line*(edge+0.25)+pool*0.42+fresnel*0.35*k,0.0,1.0));
    }
  }
  // On a chip or a small button the copy sits over the rounded edge itself, so
  // there the light on it counts as well.
  if(small<45.0)l=readable(l,face);
  // A gleam runs across as the pane arrives.
  float gleam=exp(-sq((across-mix(-1.4,1.3,u_alpha))/0.22))*(1.0-u_alpha);
  l+=gleam*(u_dark>0.5?0.25:0.4);

  vec3 col=pow(clamp(l,0.0,1.0),vec3(1.0/2.2));
  col+=(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))))-0.5)/255.0;
  o_col=vec4(clamp(col,0.0,1.0),1.0)*cover*u_alpha+under;
}
`;
