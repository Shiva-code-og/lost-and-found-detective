import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFShadowMap;
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.17;
const room = new RoomEnvironment();
const environment = new T.PMREMGenerator(renderer).fromScene(room, 0.05).texture;
room.dispose();

const material = (color, roughness = .63, metalness = .04) => new T.MeshStandardMaterial({ color, roughness, metalness });
const mesh = (geometry, surface, x = 0, y = 0, z = 0) => {
  const item = new T.Mesh(geometry, surface);
  item.position.set(x, y, z);
  item.castShadow = true;
  item.receiveShadow = true;
  return item;
};
const box = (w, h, d, r, mat, x, y, z) => mesh(new RoundedBoxGeometry(w, h, d, 3, r), mat, x, y, z);
const tube = (points, thickness, mat, samples = 30) => mesh(new T.TubeGeometry(new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p))), samples, thickness, 9, false), mat);
const ring = (radius, thickness, mat, x, y, z) => mesh(new T.TorusGeometry(radius, thickness, 12, 48), mat, x, y, z);

function sticker(symbol, label, color) {
  const c = document.createElement('canvas');
  c.width = c.height = 320;
  const ctx = c.getContext('2d');
  ctx.fillStyle = ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 7;
  const path = (points, close = false) => {
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    if (close) ctx.closePath();
  };
  if (symbol === 'mountain') {
    ctx.beginPath(); ctx.arc(160, 132, 90, 0, Math.PI * 2); ctx.stroke();
    path([[80, 159], [134, 93], [158, 120], [184, 80], [240, 159], [80, 159]]); ctx.stroke();
    path([[123, 149], [148, 136], [164, 145], [195, 115]]); ctx.stroke();
  } else if (symbol === 'triangle' || symbol === 'diamond') {
    path(symbol === 'triangle' ? [[160, 50], [247, 200], [73, 200]] : [[160, 46], [243, 130], [160, 213], [78, 130]], true); ctx.fill();
    if (symbol === 'diamond') { ctx.globalCompositeOperation = 'destination-out'; path([[160, 78], [211, 130], [160, 181], [109, 130]], true); ctx.fill(); ctx.globalCompositeOperation = 'source-over'; }
  } else if (symbol === 'moon') {
    for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc(75 + i * 55, 128, 19, 0, Math.PI * 2); if (i < 2) ctx.stroke(); else ctx.fill(); }
  } else if (symbol === 'stripe') {
    for (let i = 0; i < 3; i++) { path([[65, 125 + i * 22], [255, 125 + i * 22]]); ctx.stroke(); }
  } else if (symbol === 'circle') {
    ctx.beginPath(); ctx.ellipse(160, 135, 58, 43, 0, 0, Math.PI * 2); ctx.fill();
  } else if (symbol === 'fern') {
    path([[112, 201], [155, 138], [207, 59]]); ctx.stroke();
    for (let i = 0; i < 5; i++) {
      const x = 126 + i * 14;
      const y = 182 - i * 23;
      path([[x - 24, y - 22], [x, y], [x + 38, y - 4]]); ctx.stroke();
    }
  } else if (symbol === 'heron') {
    path([[61, 146], [103, 111], [157, 135], [203, 91], [239, 113], [200, 117], [168, 164], [128, 160], [106, 189], [98, 184], [109, 153]], true); ctx.fill();
  } else if (symbol === 'sunrise') {
    ctx.beginPath(); ctx.arc(160, 161, 63, Math.PI, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 3; i++) { path([[74 + i * 9, 164 + i * 16], [246 - i * 9, 164 + i * 16]]); ctx.stroke(); }
  } else if (symbol === 'penguin') {
    ctx.beginPath(); ctx.ellipse(160, 142, 48, 64, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalCompositeOperation = 'destination-out'; ctx.beginPath(); ctx.ellipse(160, 158, 27, 36, 0, 0, Math.PI * 2); ctx.fill(); ctx.globalCompositeOperation = 'source-over';
  }
  if (label) {
    ctx.font = `700 ${label === 'DUNE' ? 60 : 30}px Arial`;
    ctx.textAlign = 'center';
    ctx.fillText(label, 160, symbol ? 253 : 175, 270);
  }
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function label(g, spec, size, x, y, z) {
  const surface = new T.MeshBasicMaterial({ map: sticker(spec.mark, spec.label, spec.markColor || '#daccd0'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  const graphic = mesh(new T.PlaneGeometry(size, size), surface, x, y, z);
  graphic.castShadow = false;
  graphic.receiveShadow = false;
  g.add(graphic);
}

function headphones(spec) {
  const g = new T.Group();
  const shell = material(spec.color, .38, .48);
  const padding = material(spec.accent, .89);
  const hardware = material('#51505b', .41, .55);
  for (const [radX, radY, center, thickness, mat] of [[1.03, 1.16, -.1, .091, shell], [.964, 1.095, -.12, .072, padding]]) {
    const arch = Array.from({ length: 22 }, (_, i) => {
      const angle = (i / 21) * Math.PI;
      return [Math.cos(angle) * radX, Math.sin(angle) * radY + center, -.015];
    });
    g.add(tube(arch, thickness, mat, 48));
  }
  for (const side of [-1, 1]) {
    const outer = box(.19, .49, .17, .075, shell, side * .996, -.25, .015);
    outer.rotation.z = side * .14;
    g.add(outer, box(.117, .35, .18, .05, hardware, side * .954, -.39, .005));
    const cup = new T.Group();
    cup.position.set(side * .80, -.72, .095);
    cup.rotation.set(-.11, side * .43, side * -.17);
    const back = mesh(new T.CylinderGeometry(.396, .387, .244, 56, 3), shell);
    back.rotation.x = Math.PI / 2; back.scale.z = 1.25;
    cup.add(back);
    const disk = mesh(new T.SphereGeometry(.396, 48, 28), shell, 0, 0, .115);
    disk.scale.set(1, 1.25, .21);
    const cushion = ring(.323, .097, padding, 0, 0, -.174);
    cushion.scale.y = 1.23;
    const seam = ring(.365, .011, hardware, 0, 0, .121);
    seam.scale.y = 1.25;
    const lining = box(.47, .59, .03, .093, hardware, 0, 0, -.157);
    cup.add(disk, cushion, seam, lining);
    if (side === 1) {
      label(cup, spec, .52, .035, -.012, .203);
      for (let i = 0; i < 3; i++) cup.add(box(.035, .081, .040, .012, hardware, .376, -.16 + i * .11, .02));
    }
    g.add(cup);
  }
  return g;
}

function bottle(spec) {
  const g = new T.Group();
  const coat = material(spec.color, .48, .26);
  const cap = material(spec.accent, .47, .13);
  const trim = material('#a5a0a3', .4, .73);
  const profile = [[.12,-1.16],[.39,-1.16],[.49,-1.135],[.526,-1.075],[.54,-.97],[.54,.51],[.524,.65],[.487,.749],[.407,.835],[.335,.88],[.335,1.04],[.12,1.04]];
  g.add(mesh(new T.LatheGeometry(profile.map((p) => new T.Vector2(...p)), 64), coat));
  g.add(mesh(new T.CylinderGeometry(.372, .363, .235, 56), cap, 0, .989, 0));
  g.add(mesh(new T.CylinderGeometry(.52, .51, .044, 56), trim, 0, -1.081, 0));
  const flutes = material(spec.accent, .68);
  for (let i = 0; i < 32; i++) {
    const angle = (i / 32) * Math.PI * 2;
    g.add(box(.028, .162, .028, .012, flutes, .369 * Math.cos(angle), 1, .369 * Math.sin(angle)));
  }
  g.add(box(.41, .137, .49, .047, cap, 0, 1.151, .01));
  const loop = ring(.246, .054, cap, .22, 1.18, -.04);
  loop.scale.set(1.18, .63, .8);
  loop.rotation.y = -.31;
  g.add(loop);
  label(g, spec, .85, 0, -.28, .549);
  return g;
}

function book(spec) {
  const g = new T.Group();
  const cover = material(spec.color, .86);
  const edges = material('#e3d9c2', .91);
  const binding = material(spec.accent, .84);
  g.add(box(1.57, 2.14, .26, .065, edges, .034, 0, 0));
  g.add(box(1.7, 2.22, .077, .032, cover, 0, 0, -.151), box(1.70, 2.22, .081, .032, cover, 0, 0, .152));
  g.add(box(.13, 2.205, .34, .054, binding, -.806, 0, -.006));
  const grain = material('#bcb29b', .96);
  for (let i = 0; i < 13; i++) g.add(box(.007, 2.09, .003, .002, grain, .816, 0, -.111 + i * .017));
  if (spec.mark === 'fern') g.add(box(.09, 2.235, .022, .011, binding, .61, 0, .2));
  if (spec.label === 'DUNE') g.add(box(.17, .27, .024, .005, edges, .35, 1.096, .016));
  label(g, spec, 1.36, 0, .13, .196);
  return g;
}

function bag(spec) {
  const g = new T.Group();
  const fabric = material(spec.color, .96);
  const strap = material(spec.accent, .92);
  const metal = material('#b7906f', .41, .66);
  const isMessenger = spec.type === 'messenger';
  const width = isMessenger ? 2.18 : 1.63;
  const height = isMessenger ? 1.39 : 2.10;
  g.add(box(width, height, .68, .28, fabric, 0, -.06, .015));
  g.add(box(width * .84, height * .46, .26, .13, fabric, 0, -height * .19, .395));
  const zip = [[-width * .40, -height * .12, .487], [-width * .31, height * .025, .518], [0, .07, .535], [width * .29, height * .025, .518], [width * .40, -height * .12, .487]];
  g.add(tube(zip, .018, strap));
  g.add(box(.07, .19, .031, .014, metal, width * .32, -.09, .52));
  const h = height / 2;
  g.add(tube(isMessenger ? [[-.99,.32,-.1],[-1.2,1.01,-.12],[-.49,1.23,-.16],[.51,1.27,-.16],[1.18,.85,-.12],[1.02,.34,-.1]]
    : [[-.37,h-.15,-.1],[-.27,h+.13,-.1],[0,h+.24,-.1],[.27,h+.13,-.1],[.37,h-.15,-.1]], .061, strap));
  for (const sign of [-1, 1]) {
    g.add(tube([[sign * width * .35, .52, -.2], [sign * width * .43,.09,-.36],[sign * width * .36,-.63,-.32]], .077, strap));
  }
  g.add(box(.49, .36, .036, .029, strap, -.03, -.43, .525));
  label(g, spec, .45, -.03, -.42, .545);
  return g;
}

function extrude(points, depth, surface) {
  const shape = new T.Shape();
  points.forEach(([x, y], i) => i ? shape.lineTo(x, y) : shape.moveTo(x, y));
  shape.closePath();
  return mesh(new T.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSegments: 3, steps: 1, bevelSize: .018, bevelThickness: .013 }), surface);
}

function keys(spec) {
  const g = new T.Group();
  const steel = material('#98999d', .26, .84);
  const metal = material(spec.accent, .32, .73);
  g.add(ring(.375, .038, steel, -.3, .36, .04), ring(.362, .021, steel, -.298, .356, .079));
  for (const [index, angle] of [[0, -.51], [1, .51]]) {
    const key = new T.Group();
    key.position.set(-.31 + index * .34, .18 + index * .055, .052 + .071 * index);
    key.rotation.z = angle;
    const shaft = extrude([[-.14,.03], [.15,.03], [.13,-.60], [.04,-.62], [.04,-.77], [-.04,-.83], [-.11,-.78], [-.12,-.64], [-.17,-.66], [-.17,-.46], [-.115,-.44]], .061, metal);
    const bow = ring(.195, .071, metal, 0, .165, .031);
    bow.scale.x = .88;
    key.add(shaft, bow, box(.035, .52, .018, .007, steel, -.04, -.31, .07));
    g.add(key);
  }
  const fobColor = material(spec.color, .43, .23);
  let fob;
  if (spec.mark === 'star') {
    fob = extrude(Array.from({length: 10}, (_, i) => { const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? .235 : .405; return [r * Math.cos(a), r * Math.sin(a)]; }), .109, fobColor);
    fob.position.set(.40, .39, .089); fob.rotation.z = -.32;
  } else {
    fob = box(.57, .79, .16, .11, fobColor, .36, .34, .104); fob.rotation.z = -.68;
  }
  g.add(fob, ring(.105, .026, steel, .002, .48, .137));
  return g;
}

function object(spec) {
  const builders = { headphones, bottle, book, bag, messenger: bag, keys };
  return builders[spec.type](spec);
}

function studio(hero, background) {
  const scene = new T.Scene();
  scene.environment = environment;
  scene.environmentIntensity = hero ? .80 : .57;
  if (!hero) scene.background = new T.Color(background);
  scene.add(new T.HemisphereLight(hero ? '#eee1ff' : '#fff0da', '#545063', hero ? 1.6 : 1.42));
  const key = new T.DirectionalLight(hero ? '#fff2d8' : '#fff3e2', hero ? 3.15 : 2.5);
  key.position.set(-3.8, 5.6, 5.5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = key.shadow.camera.bottom = -4;
  key.shadow.camera.right = key.shadow.camera.top = 4;
  key.shadow.camera.near = .2;
  key.shadow.camera.far = 18;
  key.shadow.normalBias = .025;
  key.shadow.intensity = hero ? .76 : .60;
  scene.add(key);
  const rim = new T.DirectionalLight(hero ? '#b29beb' : '#e4eaff', hero ? 2.5 : 1.18);
  rim.position.set(4.2, .5, 1.9);
  scene.add(rim);
  const ground = mesh(new T.PlaneGeometry(40, 40), hero ? new T.ShadowMaterial({ opacity: .11 }) : material(background, 1, 0), 0, 0, -.55);
  ground.castShadow = false;
  scene.add(ground);
  return scene;
}

function frame(scene, camera, w, h) {
  renderer.setSize(w, h, false);
  renderer.render(scene, camera);
  const data = renderer.domElement.toDataURL('image/png').split(',')[1];
  for (const child of scene.children) child.traverse((value) => {
    if (value.isMesh) { value.geometry.dispose(); value.material.map?.dispose(); value.material.dispose(); }
  });
  return data;
}

window.renderPhoto = (spec, variant) => {
  const backdrop = new T.Color(spec.background);
  if (variant) backdrop.lerp(new T.Color('#a3a6a8'), .24);
  const scene = studio(false, backdrop);
  const item = object(spec);
  item.rotation.set(variant ? .17 : -.095, variant ? -.35 : .25, variant ? -.21 : .20);
  if (spec.type === 'keys') item.scale.setScalar(1.58);
  if (variant) { item.position.x = -.12; item.position.y = -.06; }
  scene.add(item);
  const scale = variant ? 1.59 : 1.74;
  const aspect = 640 / 540;
  const camera = new T.OrthographicCamera(-scale * aspect, scale * aspect, scale, -scale, .1, 40);
  camera.position.set(variant ? -.65 : .74, variant ? .59 : 1.24, 7);
  camera.lookAt(0, 0, 0);
  return frame(scene, camera, 640, 540);
};

window.renderHero = (objects) => {
  const scene = studio(true);
  const headphone = object({ ...objects.silver, color: '#c7b2e1', accent: '#817094', mark: '', label: '' });
  headphone.rotation.set(-.13, -.30, -.35);
  headphone.scale.setScalar(1.18);
  headphone.position.set(.55, .44, .22);
  scene.add(headphone);
  const flask = object({ ...objects.sun, color: '#f0b72d', accent: '#49354e', mark: 'mountain', label: '' });
  flask.rotation.set(-.04, .19, -.62);
  flask.scale.setScalar(.92);
  flask.position.set(1.89, -.56, .67);
  scene.add(flask);
  const keychain = object({ ...objects.redkeys, color: '#e0ab44', accent: '#bfb5c4' });
  keychain.rotation.set(.12, .22, -.77);
  keychain.scale.setScalar(.82);
  keychain.position.set(-.92, -.89, .57);
  scene.add(keychain);
  const camera = new T.OrthographicCamera(-2.91, 2.91, 1.92, -1.92, .1, 40);
  camera.position.set(.1, .42, 9);
  camera.lookAt(.32, .04, 0);
  return frame(scene, camera, 970, 640);
};
