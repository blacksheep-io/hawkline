import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardMaterial, Object3D, SRGBColorSpace } from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.resolve(process.argv[2] ?? path.join(root, 'test-results', 'airframes'));
const code = await build({
  stdin: {contents: `export * from './src/assets/airframe'; export * from './src/aircraft/aircraftConfig'; export * from './src/aircraft/airframeMounts';`, resolveDir:root},
  bundle: true, format:'esm', platform:'node', write:false
});
const { buildAircraftGeometry, buildLandingGearGeometry, AIRCRAFT_SPECS, AIRFRAME_MOUNTS, LIVERIES } =
  await import('data:text/javascript;base64,' + Buffer.from(code.outputFiles[0].contents).toString('base64'));

// The Three.js GLB writer reads Blob data through the browser FileReader interface.
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};

function validate(mesh) {
  const count = mesh.vertices.length / 10;
  assert.ok(Number.isInteger(count) && count > 0);
  assert.ok(mesh.vertices.every(Number.isFinite));
  assert.ok(mesh.indices.length % 3 === 0 && mesh.indices.every(i => i < count));
  for (let i=0; i<mesh.vertices.length; i+=10) {
    assert.ok(Math.abs(Math.hypot(...mesh.vertices.subarray(i+3,i+6))-1) < .001, 'non-unit normal');
  }
}

// Scene shaders work in display-space swatches. glTF vertex colors are linear.
function geometry(source, materialSet) {
  validate(source);
  const position = [], normal = [], color = [];
  const paint = [], lights = [];
  const vertices = source.vertices;
  const ink = new Color();
  for (let i = 0; i < vertices.length; i += 10) {
    position.push(...vertices.subarray(i,i+3));
    normal.push(...vertices.subarray(i+3,i+6));
    ink.setRGB(vertices[i+6],vertices[i+7],vertices[i+8],SRGBColorSpace);
    color.push(ink.r,ink.g,ink.b);
  }
  for (let i=0; i<source.indices.length; i+=3) {
    const dst = vertices[source.indices[i]*10+9] > 1.25 ? lights : paint;
    dst.push(source.indices[i], source.indices[i+1], source.indices[i+2]);
  }
  const geo = new BufferGeometry();
  for (const [name, data] of [['position',position],['normal',normal],['color',color]]) {
    geo.setAttribute(name, new BufferAttribute(new Float32Array(data),3));
  }
  geo.setIndex([...paint,...lights]);
  geo.addGroup(0,paint.length,0);
  if (lights.length) geo.addGroup(paint.length,lights.length,1);
  return new Mesh(geo,materialSet);
}

const paints = [
  new MeshStandardMaterial({name:'Aircraft enamel', vertexColors:true, roughness:.61, metalness:.25}),
  new MeshStandardMaterial({name:'Nozzle and navigation lamps', vertexColors:true, emissive:0x5c3011, roughness:.40})
];
const exporter = new GLTFExporter();
await mkdir(out, {recursive:true});
for (const spec of AIRCRAFT_SPECS) {
  const {id} = spec;
  const near = buildAircraftGeometry(id,LIVERIES[0],0);
  const far = buildAircraftGeometry(id,LIVERIES[0],1);
  validate(far);
  assert.ok(far.indices.length < near.indices.length * .5, `${id} distant triangle budget`);
  const model = new Group();
  model.name = id;
  const airframe = geometry(near,paints), gear = geometry(buildLandingGearGeometry(),paints);
  airframe.name = 'Airframe';
  gear.name = 'Undercarriage';
  model.add(airframe,gear);
  const mounts = AIRFRAME_MOUNTS[id];
  const marker = (name,x,y,z) => {
    const joint = new Object3D();
    joint.name = name;
    joint.position.set(x,y,z);
    model.add(joint);
  };
  for (const [i,x] of mounts.nozzleX.entries()) marker('Exhaust_'+(i+1),x,0,mounts.nozzleZ);
  for (const side of [-1,1]) marker(side < 0 ? 'Wingtip_L' : 'Wingtip_R',side*mounts.tipX,.10,mounts.tipZ);
  const bytes = await exporter.parseAsync(model,{binary:true});
  const imported = await new GLTFLoader().parseAsync(bytes,'');
  for (const part of model.children) {
    const restored = imported.scene.getObjectByName(part.name);
    assert.ok(restored, `${id} lost ${part.name} during export`);
    assert.ok(restored.position.distanceTo(part.position) < 1e-5, `${id} shifted ${part.name}`);
  }
  let count = 0;
  imported.scene.traverse(node => {
    if (!node.isMesh) return;
    const { position, normal, color } = node.geometry.attributes;
    assert.equal(normal.count, position.count, `${id} round-trip normals`);
    assert.equal(color.count, position.count, `${id} round-trip paint`);
    assert.ok(node.material.vertexColors, `${id} exported material must display vertex paint`);
    count += node.geometry.index.count;
  });
  assert.equal(count,near.indices.length+gear.geometry.index.count, 'round-trip index count');
  await writeFile(path.join(out,id+'.glb'),new Uint8Array(bytes));
  console.log(`${id}: ${near.indices.length/3} near / ${far.indices.length/3} far triangles; verified ${bytes.byteLength} bytes`);
}
