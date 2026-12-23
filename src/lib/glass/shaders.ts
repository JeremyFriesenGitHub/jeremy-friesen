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
 * folds, so the small picture will do for most of it, enlarged with a cubic
 * B-spline (four reads, each between two pixels), which leaves no trace of
 * its grid. Only the pixels near an edge, one in five or six, are worked out
 * anew: as crisp as drawing it all, for a fraction of the work.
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
uniform float u_alpha;
uniform float u_dark;
// The integral of a Gaussian of deviation 1, near enough for a shadow.
vec2 soft(vec2 x){return 1.0/(1.0+exp(-1.7*x));}
void main(){
  vec2 p=v_local-vec2(0.0,28.0),hs=max(u_box.zw-28.0,0.0);
  vec2 s=soft((p+hs)/32.0)-soft((p-hs)/32.0);
  float a=s.x*s.y*u_alpha*(u_dark>0.5?0.6:0.34);
  vec3 col=u_dark>0.5?vec3(0.0):vec3(0.094,0.173,0.431);
  o_col=vec4(col*a,a);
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
uniform float u_px;      // CSS pixels per buffer pixel
uniform float u_solid;   // 1 when the visitor asked for calmer glass
uniform float u_frosty;  // how much of the face is frosted
uniform float u_focus;   // 1 while it holds the keyboard's focus
uniform vec3 u_mouse;    // x, y (canvas px), presence
uniform sampler2D u_sharp;
uniform sampler2D u_frost;

const vec3 LUM=vec3(0.2126,0.7152,0.0722);

vec2 at(vec2 px){return vec2(px.x,u_size.y-px.y)/u_size;}
vec2 turn(vec2 v){return vec2(v.x*u_rot.x-v.y*u_rot.y,v.x*u_rot.y+v.y*u_rot.x);}

void main(){
  // How far in from the edge, and which way is out: a rounded box.
  vec2 p=v_local,hs=u_box.zw;
  vec2 e=abs(p)-hs+u_radius,c=max(e,0.0);
  float corner=length(c);
  float sd=min(max(e.x,e.y),0.0)+corner-u_radius;
  float cover=clamp(0.5-sd/u_px,0.0,1.0);
  if(cover<=0.0){o_col=vec4(0.0);return;}

  vec2 g=corner>0.0?c/corner:(e.x>e.y?vec2(1.0,0.0):vec2(0.0,1.0));
  vec2 out2=turn(g*vec2(p.x<0.0?-1.0:1.0,p.y<0.0?-1.0:1.0));
  float d=max(-sd,0.0);

  // The edge: a squircle dome over the outer \`bezel\` pixels.
  float small=min(hs.x,hs.y);
  float bezel=min(26.0,small*0.62);
  float thick=min(60.0,small*1.25);
  float t=clamp(d/bezel,0.0,1.0);

  // The whole pane magnifies a touch, and bulges under the pointer.
  vec2 view=-turn(p)*0.045;
  vec2 m=u_mouse.xy-v_px;
  view+=m*0.34*exp(-dot(m,m)/16200.0)*u_mouse.z;
  vec2 q=v_px+view;

  vec3 sharp,frost;
  if(t<1.0){
    float k=1.0-t,k3=k*k*k;
    float dome=pow(max(1.0-k3*k,1e-4),0.25);
    float slope=min(k3/(dome*dome*dome),9.0)*(thick/bezel)*0.62;
    vec3 n=normalize(vec3(out2*slope,1.0));
    vec3 down=vec3(0.0,0.0,-1.0);
    float depth=thick*(0.55+0.45*dome);
    vec3 r1=refract(down,n,1.0/1.45),r2=refract(down,n,1.0/1.50),r3=refract(down,n,1.0/1.56);
    vec2 o1=r1.xy/max(-r1.z,0.2)*depth;
    vec2 o2=r2.xy/max(-r2.z,0.2)*depth;
    vec2 o3=r3.xy/max(-r3.z,0.2)*depth;
    sharp=vec3(textureLod(u_sharp,at(q+o1),0.0).r,textureLod(u_sharp,at(q+o2),0.0).g,textureLod(u_sharp,at(q+o3),0.0).b);
    frost=textureLod(u_frost,at(q+o2),0.0).rgb;
  }else{
    // The face is flat: nothing bends there.
    sharp=textureLod(u_sharp,at(q),0.0).rgb;
    frost=textureLod(u_frost,at(q),0.0).rgb;
  }
  vec3 col=mix(sharp,frost,mix(0.12,u_frosty,smoothstep(0.15,1.0,t)));

  // Copy sits on the face only (every panel's padding is wider than this),
  // so the face is held to a brightness the copy can be read on, whatever
  // passes behind it. The rim is free to flare.
  float face=smoothstep(4.0,11.0,d);
  vec3 l=pow(max(col,0.0),vec3(2.2));
  float lum=dot(l,LUM);
  l=max(mix(vec3(lum),l,1.25),0.0);
  float top=1.0-smoothstep(0.0,1.0,(p.y+hs.y)/(hs.y*1.1));
  if(u_dark>0.5){
    l=mix(l*0.82+0.004,vec3(0.0065,0.0075,0.0125),0.9*u_solid)+0.014*top;
    lum=dot(l,LUM);
    const float KNEE=0.052,ROOM=0.036;
    float held=lum>KNEE?(KNEE+ROOM*(1.0-exp(-(lum-KNEE)/ROOM)))/lum:1.0;
    l*=mix(1.0,held,face);
  }else{
    l=mix(l,vec3(1.0),mix(0.30,0.92,u_solid));
    lum=dot(l,LUM);
    const float FLOOR=0.42;
    float lift=lum<FLOOR?(FLOOR-lum)/(1.0-lum):0.0;
    l=mix(l,vec3(1.0),lift*face);
  }
  col=pow(l,vec3(1.0/2.2));

  // Light: from the top left, swinging toward the pointer when it is near.
  // It catches the edge that faces it and, more softly, the far one, as
  // light leaves a slab.
  vec2 sun=vec2(-0.62,-0.78);
  vec2 toMouse=u_mouse.xy-u_box.xy;
  float near=u_mouse.z*0.85*exp(-dot(toMouse,toMouse)/490000.0);
  sun=normalize(mix(sun,toMouse/max(length(toMouse),1.0),near));
  float a=dot(out2,sun);
  float lit=pow(max(a,0.0),2.2)+0.62*pow(max(-a,0.0),2.6);
  float line=1.0-smoothstep(0.3,2.4,d);
  float glow=exp(-d/7.0);
  // Close to the pointer the rim glints; all of it does while focused.
  float glint=max(u_mouse.z*exp(-dot(m,m)/9800.0),u_focus);
  float band=(d-bezel*0.6)/(bezel*0.32);
  band=exp(-band*band)*(1.0-0.65*lit);
  if(u_dark>0.5){
    col*=1.0-0.28*band;
    col+=line*(lit*0.92+0.15+glint*0.7)+glow*(lit*0.20+glint*0.16);
  }else{
    col*=1.0-vec3(0.105,0.085,0.055)*band;
    col=mix(col,vec3(1.0),clamp(line*(lit*0.95+0.35+glint*0.6)+glow*(lit*0.45+glint*0.4),0.0,1.0));
    col+=0.05*top;
  }
  o_col=vec4(clamp(col,0.0,1.0),1.0)*cover*u_alpha;
}
`;
