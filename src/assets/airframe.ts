import type { AircraftId, LiveryPalette } from '../aircraft/aircraftConfig';
import { AIRFRAME_MOUNTS } from '../aircraft/airframeMounts';
import type { MeshGeometryData, ParticleRenderer } from '../renderer';

type Point = [x: number, y: number, z: number];
type Section = [z: number, height: number, halfWidth: number, halfHeight: number];
type WingStation = [span: number, leadingZ: number, trailingZ: number];
const UP: Point = [0, 1, 0];
const DOWN: Point = [0, -1, 0];
const STEEL = 0xcad1d0;
const INK = 0x192737;
const GLASS = 0xc3ffff;

function tint(a: number, b: number, fraction: number): number {
  const channel = (shift: number) => Math.round(((a >> shift) & 255) * (1 - fraction) + ((b >> shift) & 255) * fraction);
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

/** Flat-shaded painted facets. Both mirrored halves use the same outward winding. */
class AirframeMesh {
  vertices: number[] = [];
  indices: number[] = [];
  radius = 0;

  face(corners: Point[], paint: number, outward: Point, glow = false): void {
    const [a, b, c] = corners;
    const cross: Point = [
      (b[1]-a[1]) * (c[2]-a[2]) - (b[2]-a[2]) * (c[1]-a[1]),
      (b[2]-a[2]) * (c[0]-a[0]) - (b[0]-a[0]) * (c[2]-a[2]),
      (b[0]-a[0]) * (c[1]-a[1]) - (b[1]-a[1]) * (c[0]-a[0])
    ];
    const length = Math.hypot(...cross);
    if (length < 0.00001) return;
    const reverse = cross[0]*outward[0] + cross[1]*outward[1] + cross[2]*outward[2] < 0;
    const scale = (reverse ? -1 : 1) / length;
    const first = this.vertices.length / 10;
    for (const [x, y, z] of corners) {
      this.radius = Math.max(this.radius, Math.hypot(x, y, z));
      this.vertices.push(x, y, z, cross[0]*scale, cross[1]*scale, cross[2]*scale,
        ((paint >> 16) & 255)/255, ((paint >> 8) & 255)/255, (paint & 255)/255, glow ? 2 : 1.1);
    }
    for (let i = 1; i < corners.length - 1; i++) {
      this.indices.push(first, first + i + (reverse ? 1 : 0), first + i + (reverse ? 0 : 1));
    }
  }

  /** Eight planar chines describe a body swept between independently painted sections. */
  loft(x: number, sections: Section[], paint: (segment: number, facet: number) => number, glow = false): void {
    const profile = [[0.55,1],[-0.55,1],[-1,0.31],[-1,-0.35],[-0.58,-1],[0.58,-1],[1,-0.35],[1,0.31]];
    const rings = sections.map(([z,y,w,h]) => profile.map(([u,v]): Point => [x + u*w,y + v*h,z]));
    for (let section = 0; section < rings.length - 1; section++) {
      const a = rings[section], b = rings[section + 1];
      for (let side = 0; side < a.length; side++) {
        const next = (side + 1) % a.length;
        const direction: Point = [profile[side][0] + profile[next][0], profile[side][1] + profile[next][1], 0];
        this.face([a[side], a[next], b[next], b[side]], paint(section, side), direction, glow);
      }
    }
    this.face(rings[0], paint(0, 2), [0,0,-1], glow);
    this.face(rings[rings.length - 1], paint(sections.length - 2, 0), [0,0,1], glow);
  }

  finish(): MeshGeometryData {
    return { vertices: new Float32Array(this.vertices), indices: new Uint16Array(this.indices), boundingRadius: this.radius };
  }
}

const WINGS: Record<AircraftId, WingStation[]> = {
  falcon: [[0.42,-2.50,2.39],[1.38,-1.48,2.35],[3.06,0.42,2.58],[4.12,1.53,2.54],[4.52,1.96,2.22]],
  viper: [[0.37,-0.31,2.70],[1.14,-0.47,2.16],[2.58,-1.23,0.44],[3.74,-1.78,-0.93],[4.12,-1.86,-1.37]],
  bulwark: [[0.62,-1.78,2.68],[1.64,-1.15,2.69],[3.28,-0.68,2.32],[4.72,0.22,1.91],[5.16,0.79,1.52]]
};

// An oblique inlet lip frames a recessed throat. At chase distance the two tones
// describe the engine shoulder without requiring an outline pass.
function addInlet(m: AirframeMesh, x: number, z: number, width: number, p: LiveryPalette): void {
  const sign = Math.sign(x);
  const mouth = (u: number, v: number, inset: number): Point =>
    [x + sign * u * width, -.04 + v * width * .72, z + u * .24 - v * .22 + inset];
  const rim = [[-.73, .85], [.75, .73], [1., -.5], [-.75, -.8]];
  for (let i = 0; i < rim.length; i++) {
    const [u, v] = rim[i], [nextU, nextV] = rim[(i + 1) % 4];
    m.face([mouth(u,v,0), mouth(nextU,nextV,0), mouth(nextU*.76,nextV*.73,.12),
      mouth(u*.76,v*.73,.12)], i === 0 ? STEEL : p.bodyDark, [0,0,-1]);
    m.face([mouth(u,v,0), mouth(u*.80,v*.88,1.18), mouth(nextU*.80,nextV*.88,1.18),
      mouth(nextU,nextV,0)], i === 0 ? tint(p.body,STEEL,.4) : p.body, [sign*(nextU+u),nextV+v,0]);
  }
  m.face(rim.map(([u,v]) => mouth(u*.76, v*.73, .125)), 0x112031, [0,0,-1]);
}

/** The distant mesh keeps planform, fin count and engine lights; panel seams merge into the wing. */
function buildDistantAirframe(id: AircraftId, p: LiveryPalette): MeshGeometryData {
  const m = new AirframeMesh();
  const mounts = AIRFRAME_MOUNTS[id];
  const width = id === 'bulwark' ? 1.3 : id === 'viper' ? .73 : .96;
  const nose = id === 'viper' ? -6.15 : id === 'bulwark' ? -4.86 : -5.40;
  m.loft(0, [[nose,.08,.04,.04],[-1.8,.16,width*.75,.62],[.65,.17,width,.68],[3.58,.03,width*.68,.36]],
    (_, side) => side === 0 ? tint(p.body,STEEL,.38) : p.body);
  m.loft(0,[[-3.2,.55,.14,.10],[-1.9,.78,.55,.42],[-.60,.59,.26,.14]],() => p.canopy);
  for (const sign of [-1, 1]) {
    const stations = WINGS[id];
    const a = stations[0], b = stations[3], c = stations[4];
    const upper: Point[] = [[sign*a[0],.12,a[1]],[sign*b[0],.12,b[1]],
      [sign*b[0],.12,b[2]],[sign*a[0],.12,a[2]]];
    m.face(upper, p.body, UP);
    m.face(upper, p.bodyDark, DOWN);
    m.face([[sign*b[0],.12,b[1]],[sign*c[0],.12,c[1]],[sign*c[0],.12,c[2]],[sign*b[0],.12,b[2]]],p.trim,UP);
    const aft: Point[] = id === 'viper'
      ? [[sign*.38,.24,-2.9],[sign*1.87,.24,-2.13],[sign*1.87,.24,-1.54],[sign*.38,.24,-1.60]]
      : [[sign*.52,.24,1.57],[sign*2.8,.24,3.19],[sign*2.8,.24,3.86],[sign*.52,.24,3.57]];
    m.face(aft, p.body, UP);
    m.face(aft, p.bodyDark, DOWN);
  }
  for (const x of mounts.nozzleX) {
    const r = mounts.nozzleRadius, z = mounts.nozzleZ;
    m.loft(x,[[-1.35,-.06,r,r],[1.45,0,r*1.2,r],[z,0,r*.92,r*.87]],() => p.bodyDark);
    m.loft(x,[[z+.01,0,r*.68,r*.65],[z+.04,0,r*.64,r*.61]],()=>p.exhaust,true);
    const base = id === 'viper' ? 0 : x;
    const lean = id === 'viper' ? 0 : Math.sign(x)*.52;
    const fin: Point[] = [[base,.25,1.45],[base+lean,id==='bulwark'?1.68:2.12,2.6],
      [base+lean,id==='bulwark'?1.68:2.12,3.18],[base,.25,3.59]];
    m.face(fin,p.trim,[1,0,0]);
    m.face(fin,p.trim,[-1,0,0]);
  }
  return m.finish();
}

function addWing(m: AirframeMesh, stations: WingStation[], sign: number, p: LiveryPalette, detailed: boolean): void {
  const topColor = tint(p.body, STEEL, 0.30);
  const trims = detailed ? [0,0.12,0.53,0.73,0.82,1] : [0,0.18,0.80,1];
  const at = (s: WingStation, chord: number, y: number): Point =>
    [sign*s[0], y, s[1] + (s[2]-s[1])*chord];
  const top = (s: WingStation, t: number): Point => at(s, t, 0.10 + Math.sin(Math.PI*t)*0.13 - s[0]*0.013);
  for (let i=1; i<stations.length; i++) {
    const a = stations[i-1], b = stations[i];
    for (let j=1; j<trims.length; j++) {
      const t = trims[j-1], u = trims[j];
      let paint = i === stations.length-1 ? p.trim : topColor;
      if (u <= 0.18) paint = i > 1 ? p.trim : STEEL;
      if (i < stations.length-1 && t >= 0.73) paint = t >= 0.80 ? p.body : p.bodyDark;
      if (i === 2 && t >= 0.5 && t < 0.73) paint = p.body;
      m.face([top(a,t),top(b,t),top(b,u),top(a,u)], paint, UP);
    }
    m.face([at(a,0,-0.11),at(b,0,-0.08),at(b,1,-0.08),at(a,1,-0.11)],p.bodyDark,DOWN);
    m.face([top(a,0),top(b,0),at(b,0,-0.08),at(a,0,-0.11)],p.bodyDark,[0,0,-1]);
    m.face([top(a,1),top(b,1),at(b,1,-0.08),at(a,1,-0.11)],INK,[0,0,1]);
  }
  const tip = stations[stations.length-1];
  m.face([top(tip,0),top(tip,1),at(tip,1,-0.08),at(tip,0,-0.08)],p.trim,[sign,0,0]);
  if (detailed) {
    // A swept flight marking follows the two facets across the broad wing panel.
    const marking = (span: number, chord: number): Point => {
      const inner = stations[1], outer = stations[2];
      const station: WingStation = [
        inner[0] + (outer[0] - inner[0]) * span,
        inner[1] + (outer[1] - inner[1]) * span,
        inner[2] + (outer[2] - inner[2]) * span
      ];
      const point = top(station, chord);
      point[1] += 0.018;
      return point;
    };
    m.face([marking(.19,.39), marking(.76,.24), marking(.69,.36), marking(.21,.51)], 0xffdfaa, UP);
    m.face([marking(.25,.57), marking(.62,.46), marking(.55,.55), marking(.26,.64)], p.trim, UP);
  }
}

/** Canted stabilizer with a broad orange rudder, pale cap and cut-back trailing edge. */
function addFin(m: AirframeMesh, x: number, sign: number, z: number, h: number, lean: number, p: LiveryPalette): void {
  const outline: Point[] = [[x,0.32,z-0.63],[x+sign*lean,h,z+0.50],[x+sign*lean,h,z+1.08],[x+sign*lean*0.22,0.36,z+1.31]];
  const side = (offset: number) => outline.map(([a,b,c]): Point => [a+offset,b,c]);
  const a = side(-0.085), b = side(0.085);
  for (const offset of [-1,1]) {
    const pts = offset < 0 ? a : b;
    const at = (l: Point, r: Point, t: number): Point => [l[0]+t*(r[0]-l[0]),l[1]+t*(r[1]-l[1]),l[2]+t*(r[2]-l[2])];
    const leading = at(pts[0],pts[3],0.36), upper = at(pts[1],pts[2],0.38);
    m.face([pts[0],pts[1],upper,leading],p.bodyDark,[offset,0,0]);
    m.face([leading,upper,pts[2],pts[3]],p.trim,[offset,0,0]);
    const stripe: Point[] = [at(leading,upper,0.53),at(pts[3],pts[2],0.53),at(pts[3],pts[2],0.65),at(leading,upper,0.65)];
    for (const v of stripe) v[0] += offset*0.007;
    m.face(stripe,0xffdfaa,[offset,0,0]);
  }
  m.face([a[0],a[1],b[1],b[0]],p.bodyDark,[0,1,-1]);
  m.face([a[1],a[2],b[2],b[1]],STEEL,UP);
  m.face([a[2],a[3],b[3],b[2]],INK,[0,0,1]);
}

export function buildAircraftGeometry(id: AircraftId, p: LiveryPalette, lod: 0 | 1 = 0): MeshGeometryData {
  if (lod === 1) return buildDistantAirframe(id, p);
  const m = new AirframeMesh();
  const mounts = AIRFRAME_MOUNTS[id];
  const bright = tint(p.body, STEEL, 0.48);
  const medium = tint(p.body, STEEL, 0.16);
  const fuselageWidth = id === 'bulwark' ? 1.03 : id === 'viper' ? 0.69 : 0.85;
  const nose = id === 'viper' ? -6.15 : id === 'bulwark' ? -4.86 : -5.40;
  const hullPaint = (segment: number, side: number) => {
    if (segment === 0) return p.bodyDark;
    if (side === 0) return segment === 3 ? medium : bright;
    if (side === 1 || side === 7) return medium;
    return side === 2 || side === 6 ? p.body : p.bodyDark;
  };
  m.loft(0,[[nose,0.04,0.035,0.04],[nose+1.15,0.14,0.30,0.28],[-3.05,0.18,0.52,0.44],
    [-1.24,0.20,fuselageWidth,0.66],[0.58,0.20,fuselageWidth*1.24,0.66],
    [2.05,0.14,fuselageWidth*1.1,0.51],[3.42,0.05,0.41,0.27]],hullPaint);
  // Dark gasket around a segmented, bright top-lit canopy.
  m.loft(0,[[-3.42,0.51,0.18,0.12],[-2.68,0.64,0.53,0.33],[-1.72,0.67,0.58,0.47],[-0.70,0.64,0.46,0.25],[-0.28,0.64,0.19,0.10]],()=>INK);
  m.loft(0,[[-3.31,0.58,0.13,0.12],[-2.64,0.74,0.48,0.34],[-2.06,0.82,0.52,0.43],
    [-1.98,0.82,0.52,0.43],[-1.54,0.81,0.52,0.37],[-0.73,0.70,0.36,0.22]],(seg,side) => {
    if (seg === 2) return p.bodyDark;
    if (side === 0) return seg === 1 ? GLASS : tint(p.canopy,GLASS,0.38);
    if (side === 1 || side === 7) return p.canopy;
    return tint(p.canopy,INK,0.58);
  });

  for (const sign of [-1,1]) {
    addWing(m,WINGS[id],sign,p,true);
    const stabilizer: WingStation[] = id === 'viper' ? [[0.53,-3.0,-1.60],[1.87,-2.13,-1.54]]
      : [[0.52,1.57,3.57],[1.38,2.15,3.71],[id==='falcon'?2.78:2.98,3.19,3.87]];
    addWing(m,stabilizer,sign,p,false);
    {
      const railX = id === 'bulwark' ? 3.14 : 2.48;
      const railZ = id === 'viper' ? -0.63 : 0.55;
      m.loft(sign*railX,[[railZ-0.43,-0.13,0.07,0.08],[railZ+0.32,-0.19,0.08,0.22],[railZ+0.60,-0.18,0.07,0.16]],()=>INK);
      m.loft(sign*railX,[[railZ-1.27,-0.35,0.025,0.025],[railZ-0.90,-0.35,0.12,0.12],
        [railZ-0.69,-0.35,0.12,0.12],[railZ+0.72,-0.35,0.12,0.12]],(seg)=>seg===1 ? p.trim : STEEL);
      m.face([[sign*(railX-0.32),-0.35,railZ+0.72],[sign*railX,-0.35,railZ+0.10],
        [sign*(railX+0.32),-0.35,railZ+0.72]],p.body,UP);
      m.face([[sign*railX,-.35,railZ+.1],[sign*railX,-.70,railZ+.74],[sign*railX,-.33,railZ+.72]],p.bodyDark,[sign,0,0]);
    }
    const intakeX = id === 'bulwark' ? 1.42 : id === 'viper' ? .70 : .98;
    addInlet(m, sign*intakeX, id === 'bulwark' ? -2.38 : -1.99, id==='viper'?.40:.58, p);
    const wingTip = WINGS[id][3];
    m.loft(sign*wingTip[0], [[wingTip[1]+.14,.14,.045,.04],[wingTip[1]+.29,.16,.085,.055]],
      () => sign < 0 ? 0xff593d : 0x59f2aa, true);
  }

  // Falcon's dorsal fairing, Viper's long narrow spine, and the Bulwark's twin
  // engine booms break up the backlit upper silhouette on the outbound chase.
  const spineX = id === 'bulwark' ? [-1.31, 1.31] : [0];
  for (const x of spineX) {
    const wide = id === 'viper' ? .24 : .39;
    const top = id === 'bulwark' ? .66 : .88;
    m.loft(x,[[-.70,top-.15,wide*.60,.08],[-.10,top,wide,.18],
      [1.04,top+.04,wide*.85,.18],[2.42,top-.20,wide*.58,.08]],
      (seg, side) => side===0 && seg===2 ? p.trim : side===0 ? bright : p.body);
  }

  if (id === 'viper') addFin(m,0,1,2.05,2.18,0,p);
  else for (const sign of [-1,1]) addFin(m,sign*(id==='bulwark'?1.25:0.78),sign,2.02,id==='bulwark'?1.63:1.98,0.47,p);

  for (const x of mounts.nozzleX) {
    const r = mounts.nozzleRadius, z = mounts.nozzleZ;
    // Dark inlet face, angular nacelle shoulders and a segmented metallic nozzle collar.
    m.loft(x,[[-1.52,-0.06,r*0.74,r*0.61],[-1.36,-0.06,r*1.14,r*1.06],[0.23,0.01,r*1.28,r*1.12],
      [1.52,0.03,r*1.24,r*1.09],[z-0.72,0,r*1.10,r],[z-0.61,0,r*1.12,r*1.04],[z-0.19,0,r,r*0.96],[z,0,r*0.95,r*0.9]],
      (seg,side)=>seg===0?INK:seg===4?STEEL:seg>=5?(side%2===0?INK:p.bodyDark):side===0?bright:side===7||side===1?medium:p.bodyDark);
    m.loft(x,[[z+0.005,0,r*0.78,r*0.74],[z+0.08,0,r*0.59,r*0.55]],()=>0xef531d,true);
    m.loft(x,[[z+0.085,0,r*0.39,r*0.37],[z+0.10,0,r*0.33,r*0.31]],()=>p.exhaust,true);
  }
  return m.finish();
}

/** Three articulated undercarriage legs. The tires touch the deck 1.9 m below the hull origin. */
export function buildLandingGearGeometry(): MeshGeometryData {
  const mesh = new AirframeMesh();
  for (const [x, z, radius] of [[0, -2.75, .32], [-1.32, 1.06, .43], [1.32, 1.06, .43]]) {
    const axleY = -1.9 + radius;
    mesh.loft(x, [
      [z - .25, -.67, .12, .64], [z - .06, -.67, .15, .64],
      [z + .03, axleY + .17, .09, .22], [z + .16, axleY + .14, .10, .2]
    ], segment => segment === 1 ? STEEL : 0x697a86);
    const wheelX = x + (x < 0 ? -.16 : .16);
    const ring = (side: number, r: number): Point[] => Array.from({length: 10}, (_, i) => {
      const a = 2 * Math.PI * i / 10;
      return [wheelX + side * .14, axleY + r * Math.cos(a), z + r * Math.sin(a)];
    });
    const left = ring(-1, radius), right = ring(1, radius);
    for (let i = 0; i < left.length; i++) {
      const next = (i + 1) % left.length;
      mesh.face([left[i], right[i], right[next], left[next]], 0x242b38,
        [0, left[i][1] - axleY, left[i][2] - z]);
    }
    for (const side of [-1, 1]) {
      mesh.face(side < 0 ? left : right, 0x171e2a, [side, 0, 0]);
      mesh.face(ring(side * 1.04, radius * .50), 0x8797a0, [side, 0, 0]);
    }
  }
  return mesh.finish();
}

/** Draw tapered, pulsing exhaust through the shared billboard batch at the model's actual nozzles. */
export function drawEngineExhaust(particles: ParticleRenderer, model: Float32Array, id: AircraftId, boosting: boolean, time: number, idle = false): void {
  const { nozzleX, nozzleZ, nozzleRadius } = AIRFRAME_MOUNTS[id];
  for (const x of nozzleX) {
    const pulse = 0.92 + 0.08*Math.sin(time*29+x*3);
    if (idle) {
      const z = nozzleZ + .14;
      const glow = .70 + .20*Math.sin(time*3.2+x);
      particles.pushParticle(model[12]+model[0]*x+model[8]*z, model[13]+model[1]*x+model[9]*z,
        model[14]+model[2]*x+model[10]*z, nozzleRadius*glow, 1, .43, .14, .72);
      continue;
    }
    for (let i=3; i>=0; i--) {
      const t = i/3, z = nozzleZ + 0.18 + (boosting ? 1.95 : 0.88)*pulse*t;
      particles.pushParticle(model[12]+model[0]*x+model[8]*z,model[13]+model[1]*x+model[9]*z,
        model[14]+model[2]*x+model[10]*z, nozzleRadius*(1.75-t*1.28)*pulse,
        1, 0.88-t*0.66, 0.45-t*0.43, 1-t*0.2);
    }
  }
}
