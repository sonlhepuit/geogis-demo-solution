// Generates a synthetic IFC4 office building used by the IFC Copilot demo.
// Everything here is invented sample data: no customer model is involved.
// Usage: node scripts/generate-sample-ifc.mjs [outputPath]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const OUT = process.argv[2] || 'public/samples/demo-tower.ifc';

// Deterministic pseudo random so regenerating gives the same file.
let seed = 20261207;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const GUID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
const guid = () => {
  let s = GUID_CHARS[Math.floor(rand() * 4)];
  for (let i = 1; i < 22; i++) s += GUID_CHARS[Math.floor(rand() * 64)];
  return s;
};

const lines = [];
let nextId = 1;
const add = (text) => {
  const id = nextId++;
  lines.push(`#${id}=${text};`);
  return id;
};
const num = (v) => {
  const s = Number(v.toFixed(4)).toString();
  return s.includes('.') || s.includes('E') || s.includes('e') ? s : `${s}.`;
};
const str = (v) => (v === null || v === undefined ? '$' : `'${String(v).replace(/'/g, "''")}'`);
const ref = (id) => `#${id}`;
const list = (ids) => `(${ids.map(ref).join(',')})`;

// ---------- Shared geometry helpers ----------
const ORIGIN = add('IFCCARTESIANPOINT((0.,0.,0.))');
const DIR_Z = add('IFCDIRECTION((0.,0.,1.))');
const DIR_X = add('IFCDIRECTION((1.,0.,0.))');
const WORLD = add(`IFCAXIS2PLACEMENT3D(${ref(ORIGIN)},${ref(DIR_Z)},${ref(DIR_X)})`);
const CONTEXT = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${ref(WORLD)},$)`);
const BODY = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ref(CONTEXT)},$,.MODEL_VIEW.,$)`);
const UNITS = add(
  `IFCUNITASSIGNMENT((${[
    add('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)'),
    add('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)'),
    add('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)'),
    add('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)'),
  ]
    .map(ref)
    .join(',')}))`,
);

const point3 = (x, y, z) => add(`IFCCARTESIANPOINT((${num(x)},${num(y)},${num(z)}))`);
const dir3 = (x, y, z) => add(`IFCDIRECTION((${num(x)},${num(y)},${num(z)}))`);
const placement = (relTo, x, y, z, angleRad = 0) => {
  const axis = add(
    `IFCAXIS2PLACEMENT3D(${ref(point3(x, y, z))},${ref(DIR_Z)},${ref(
      angleRad === 0 ? DIR_X : dir3(Math.cos(angleRad), Math.sin(angleRad), 0),
    )})`,
  );
  return add(`IFCLOCALPLACEMENT(${relTo ? ref(relTo) : '$'},${ref(axis)})`);
};

const styleCache = new Map();
const surfaceStyle = (name, [r, g, b], transparency = 0) => {
  const key = `${name}`;
  if (styleCache.has(key)) return styleCache.get(key);
  const colour = add(`IFCCOLOURRGB($,${num(r)},${num(g)},${num(b)})`);
  const shading = add(`IFCSURFACESTYLESHADING(${ref(colour)},${num(transparency)})`);
  const style = add(`IFCSURFACESTYLE(${str(name)},.BOTH.,(${ref(shading)}))`);
  styleCache.set(key, style);
  return style;
};

// Box from local origin: x in [0,lx], y centred on 0 (thickness ly), z in [0,lz]
// When centred=true the box is centred in x and y.
const boxShape = (lx, ly, lz, style, centred = false) => {
  const pos2d = add(`IFCAXIS2PLACEMENT2D(${ref(add(`IFCCARTESIANPOINT((${num(centred ? 0 : lx / 2)},0.))`))},$)`);
  const profile = add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${ref(pos2d)},${num(lx)},${num(ly)})`);
  const solidPos = add(`IFCAXIS2PLACEMENT3D(${ref(ORIGIN)},$,$)`);
  const solid = add(`IFCEXTRUDEDAREASOLID(${ref(profile)},${ref(solidPos)},${ref(DIR_Z)},${num(lz)})`);
  add(`IFCSTYLEDITEM(${ref(solid)},(${ref(style)}),$)`);
  const rep = add(`IFCSHAPEREPRESENTATION(${ref(BODY)},'Body','SweptSolid',(${ref(solid)}))`);
  return add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${ref(rep)}))`);
};

// ---------- Properties ----------
const relDefs = []; // {pset, objects[]}
const value = (v) => {
  if (typeof v === 'boolean') return `IFCBOOLEAN(${v ? '.T.' : '.F.'})`;
  if (typeof v === 'number') return `IFCREAL(${num(v)})`;
  return `IFCLABEL(${str(v)})`;
};
const pset = (objectId, name, props) => {
  const propIds = Object.entries(props).map(([k, v]) => add(`IFCPROPERTYSINGLEVALUE(${str(k)},$,${value(v)},$)`));
  const ps = add(`IFCPROPERTYSET(${str(guid())},$,${str(name)},$,${list(propIds)})`);
  relDefs.push({ def: ps, objects: [objectId] });
};
const qto = (objectId, name, quantities) => {
  const ids = Object.entries(quantities).map(([k, v]) => {
    const kind = /Area/.test(k) ? 'AREA' : /Volume/.test(k) ? 'VOLUME' : 'LENGTH';
    return add(`IFCQUANTITY${kind}(${str(k)},$,$,${num(v)},$)`);
  });
  const q = add(`IFCELEMENTQUANTITY(${str(guid())},$,${str(name)},$,$,${list(ids)})`);
  relDefs.push({ def: q, objects: [objectId] });
};

// ---------- Spatial structure ----------
const PROJECT = add(`IFCPROJECT(${str(guid())},$,'Demo Tower',$,$,'Sample office building','Concept',(${ref(CONTEXT)}),${ref(UNITS)})`);
const sitePl = placement(null, 0, 0, 0);
const SITE = add(
  `IFCSITE(${str(guid())},$,'Demo Site',$,$,${ref(sitePl)},$,$,.ELEMENT.,(21,1,48,0),(105,51,9,0),12.,$,$)`,
);
const bldPl = placement(sitePl, 0, 0, 0);
const BUILDING = add(`IFCBUILDING(${str(guid())},$,'Demo Tower',$,$,${ref(bldPl)},$,$,.ELEMENT.,$,$,$)`);
add(`IFCRELAGGREGATES(${str(guid())},$,$,$,${ref(PROJECT)},(${ref(SITE)}))`);
add(`IFCRELAGGREGATES(${str(guid())},$,$,$,${ref(SITE)},(${ref(BUILDING)}))`);

// Styles
const S = {
  extWall: surfaceStyle('Exterior wall', [0.86, 0.84, 0.8]),
  intWall: surfaceStyle('Interior wall', [0.95, 0.95, 0.93]),
  fireWall: surfaceStyle('Fire wall', [0.93, 0.78, 0.72]),
  slab: surfaceStyle('Concrete slab', [0.7, 0.71, 0.73]),
  column: surfaceStyle('Concrete column', [0.6, 0.62, 0.66]),
  door: surfaceStyle('Door', [0.55, 0.38, 0.24]),
  fireDoor: surfaceStyle('Fire door', [0.75, 0.2, 0.15]),
  window: surfaceStyle('Glazing', [0.45, 0.68, 0.85], 0.35),
  space: surfaceStyle('Space', [0.4, 0.75, 0.55], 0.82),
};

const LX = 30; // building length (x)
const LY = 18; // building depth (y)
const H = 3.6; // storey height
const SLAB = 0.25;
const EXT_T = 0.25;
const INT_T = 0.15;
const CORRIDOR = [7.5, 10.5];
const LEVELS = 5;
const STATUS = ['Completed', 'Completed', 'In progress', 'Planned', 'Planned'];
const ROOMS = [
  // [name, x0, x1, side] side: 'S' (y 0..7.5) or 'N' (10.5..18)
  ['Office', 0, 10, 'S'],
  ['Meeting', 10, 20, 'S'],
  ['Office', 20, 30, 'S'],
  ['Office', 0, 10, 'N'],
  ['Server room', 10, 20, 'N'],
  ['Office', 20, 30, 'N'],
];

const storeyIds = [];
const levelElements = [];

for (let lv = 0; lv < LEVELS; lv++) {
  const elev = lv * H;
  const stPl = placement(bldPl, 0, 0, elev);
  const levelName = `Level ${String(lv + 1).padStart(2, '0')}`;
  const storey = add(`IFCBUILDINGSTOREY(${str(guid())},$,${str(levelName)},$,$,${ref(stPl)},$,$,.ELEMENT.,${num(elev)})`);
  storeyIds.push(storey);
  const els = [];
  const spaces = [];
  const status = STATUS[lv];
  const construction = (id) => pset(id, 'Demo_Construction', { Status: status, Phase: `Phase ${lv < 2 ? 1 : 2}` });

  // Floor slab
  {
    const shape = boxShape(LX, LY, SLAB, S.slab);
    // profile is centred on y=0, so shift placement by LY/2
    const id = add(
      `IFCSLAB(${str(guid())},$,${str(`Floor slab L${lv + 1}`)},$,$,${ref(placement(stPl, 0, LY / 2, -SLAB))},${ref(shape)},$,.FLOOR.)`,
    );
    pset(id, 'Pset_SlabCommon', { IsExternal: false, LoadBearing: true, FireRating: 'REI120' });
    qto(id, 'Qto_SlabBaseQuantities', { Depth: SLAB, NetArea: LX * LY, NetVolume: LX * LY * SLAB });
    construction(id);
    els.push(id);
  }

  // Exterior walls: segments
  const wallH = H - SLAB;
  const extSegments = [];
  for (let i = 0; i < 3; i++) extSegments.push({ x: i * 10, y: 0, len: 10, ang: 0, side: 'South' });
  for (let i = 0; i < 3; i++) extSegments.push({ x: (i + 1) * 10, y: LY, len: 10, ang: Math.PI, side: 'North' });
  for (let i = 0; i < 2; i++) extSegments.push({ x: LX, y: i * 9, len: 9, ang: Math.PI / 2, side: 'East' });
  for (let i = 0; i < 2; i++) extSegments.push({ x: 0, y: (i + 1) * 9, len: 9, ang: -Math.PI / 2, side: 'West' });
  extSegments.forEach((seg, i) => {
    const shape = boxShape(seg.len, EXT_T, wallH, S.extWall);
    const id = add(
      `IFCWALL(${str(guid())},$,${str(`Exterior wall ${seg.side} ${lv + 1}.${i + 1}`)},$,$,${ref(
        placement(stPl, seg.x, seg.y, 0, seg.ang),
      )},${ref(shape)},$,.STANDARD.)`,
    );
    pset(id, 'Pset_WallCommon', { IsExternal: true, LoadBearing: true, FireRating: 'REI90', ThermalTransmittance: 0.45 });
    qto(id, 'Qto_WallBaseQuantities', {
      Length: seg.len,
      Height: wallH,
      Width: EXT_T,
      NetSideArea: seg.len * wallH,
      NetVolume: seg.len * wallH * EXT_T,
    });
    construction(id);
    els.push(id);
  });

  // Corridor walls (fire rated) and partitions
  let wn = 0;
  for (const cy of CORRIDOR) {
    for (let i = 0; i < 3; i++) {
      const shape = boxShape(10, INT_T, wallH, S.fireWall);
      const id = add(
        `IFCWALL(${str(guid())},$,${str(`Corridor wall ${lv + 1}.${++wn}`)},$,$,${ref(
          placement(stPl, i * 10, cy, 0),
        )},${ref(shape)},$,.STANDARD.)`,
      );
      pset(id, 'Pset_WallCommon', { IsExternal: false, LoadBearing: false, FireRating: 'EI60' });
      qto(id, 'Qto_WallBaseQuantities', {
        Length: 10,
        Height: wallH,
        Width: INT_T,
        NetSideArea: 10 * wallH,
        NetVolume: 10 * wallH * INT_T,
      });
      construction(id);
      els.push(id);
    }
  }
  for (const px of [10, 20]) {
    for (const [y0, len] of [
      [0, 7.5],
      [10.5, 7.5],
    ]) {
      const shape = boxShape(len, INT_T, wallH, S.intWall);
      const id = add(
        `IFCWALL(${str(guid())},$,${str(`Partition wall ${lv + 1}.${++wn}`)},$,$,${ref(
          placement(stPl, px, y0, 0, Math.PI / 2),
        )},${ref(shape)},$,.PARTITIONING.)`,
      );
      pset(id, 'Pset_WallCommon', { IsExternal: false, LoadBearing: false, FireRating: '' });
      qto(id, 'Qto_WallBaseQuantities', {
        Length: len,
        Height: wallH,
        Width: INT_T,
        NetSideArea: len * wallH,
        NetVolume: len * wallH * INT_T,
      });
      construction(id);
      els.push(id);
    }
  }

  // Columns
  let cn = 0;
  for (const cx of [0, 10, 20, 30]) {
    for (const cy of [0, 9, 18]) {
      const shape = boxShape(0.45, 0.45, wallH, S.column, true);
      const id = add(
        `IFCCOLUMN(${str(guid())},$,${str(`Column C${lv + 1}-${++cn}`)},$,$,${ref(
          placement(stPl, cx, cy, 0),
        )},${ref(shape)},$,.COLUMN.)`,
      );
      pset(id, 'Pset_ColumnCommon', { LoadBearing: true, FireRating: 'R120' });
      qto(id, 'Qto_ColumnBaseQuantities', { Length: wallH, NetVolume: 0.45 * 0.45 * wallH });
      construction(id);
      els.push(id);
    }
  }

  // Doors: one per room, in corridor walls
  ROOMS.forEach(([room, x0], i) => {
    const fire = room === 'Server room' || room === 'Meeting';
    const y = room && ROOMS[i][3] === 'S' ? CORRIDOR[0] : CORRIDOR[1];
    const w = room === 'Meeting' ? 1.2 : 0.9;
    const shape = boxShape(w, INT_T + 0.06, 2.1, fire ? S.fireDoor : S.door);
    const id = add(
      `IFCDOOR(${str(guid())},$,${str(`Door D${lv + 1}.${String(i + 1).padStart(2, '0')}`)},$,$,${ref(
        placement(stPl, x0 + 4, y, 0),
      )},${ref(shape)},$,2.1,${num(w)},.DOOR.,.SINGLE_SWING_LEFT.,$)`,
    );
    pset(id, 'Pset_DoorCommon', { IsExternal: false, FireRating: fire ? 'EI30' : '', SelfClosing: fire });
    qto(id, 'Qto_DoorBaseQuantities', { Width: w, Height: 2.1, Area: w * 2.1 });
    construction(id);
    els.push(id);
  });
  if (lv === 0) {
    const shape = boxShape(2.0, EXT_T + 0.06, 2.4, S.door);
    const id = add(
      `IFCDOOR(${str(guid())},$,'Main entrance',$,$,${ref(placement(stPl, 14, 0, 0))},${ref(
        shape,
      )},$,2.4,2.,.DOOR.,.DOUBLE_DOOR_SINGLE_SWING.,$)`,
    );
    pset(id, 'Pset_DoorCommon', { IsExternal: true, FireRating: '', SelfClosing: false });
    qto(id, 'Qto_DoorBaseQuantities', { Width: 2, Height: 2.4, Area: 4.8 });
    construction(id);
    els.push(id);
  }

  // Windows on long facades (skip entrance bay on level 1)
  let wi = 0;
  for (const [y, side] of [
    [0, 'South'],
    [LY, 'North'],
  ]) {
    for (let i = 0; i < 9; i++) {
      const x = 1.6 + i * 3.25;
      if (lv === 0 && side === 'South' && x > 12.5 && x < 17) continue;
      const shape = boxShape(1.5, EXT_T + 0.06, 1.5, S.window);
      const id = add(
        `IFCWINDOW(${str(guid())},$,${str(`Window ${side} W${lv + 1}.${++wi}`)},$,$,${ref(
          placement(stPl, x, y, 0.9),
        )},${ref(shape)},$,1.5,1.5,.WINDOW.,.SINGLE_PANEL.,$)`,
      );
      pset(id, 'Pset_WindowCommon', { IsExternal: true, ThermalTransmittance: 1.6, FireRating: '' });
      qto(id, 'Qto_WindowBaseQuantities', { Width: 1.5, Height: 1.5, Area: 2.25 });
      construction(id);
      els.push(id);
    }
  }

  // Spaces
  ROOMS.forEach(([room, x0, x1, side], i) => {
    const y0 = side === 'S' ? 0 : CORRIDOR[1];
    const depth = 7.5;
    const len = x1 - x0;
    const shape = boxShape(len - 0.3, depth - 0.3, 3.0, S.space);
    const code = `${lv + 1}.${String(i + 1).padStart(2, '0')}`;
    const id = add(
      `IFCSPACE(${str(guid())},$,${str(code)},$,$,${ref(
        placement(stPl, x0 + 0.15, y0 + depth / 2, 0),
      )},${ref(shape)},${str(`${room} ${code}`)},.ELEMENT.,.INTERNAL.,$)`,
    );
    pset(id, 'Pset_SpaceCommon', { Category: room, IsExternal: false, OccupancyNumber: room === 'Server room' ? 0 : room === 'Meeting' ? 16 : 10 });
    qto(id, 'Qto_SpaceBaseQuantities', { Height: 3.0, NetFloorArea: (len - 0.3) * (depth - 0.3), GrossFloorArea: len * depth });
    construction(id);
    spaces.push(id);
  });
  {
    const shape = boxShape(LX - 0.3, CORRIDOR[1] - CORRIDOR[0] - 0.3, 3.0, S.space);
    const code = `${lv + 1}.00`;
    const id = add(
      `IFCSPACE(${str(guid())},$,${str(code)},$,$,${ref(
        placement(stPl, 0.15, (CORRIDOR[0] + CORRIDOR[1]) / 2, 0),
      )},${ref(shape)},${str(`Corridor ${code}`)},.ELEMENT.,.INTERNAL.,$)`,
    );
    const area = (LX - 0.3) * (CORRIDOR[1] - CORRIDOR[0] - 0.3);
    pset(id, 'Pset_SpaceCommon', { Category: 'Corridor', IsExternal: false, OccupancyNumber: 0 });
    qto(id, 'Qto_SpaceBaseQuantities', { Height: 3.0, NetFloorArea: area, GrossFloorArea: LX * 3 });
    construction(id);
    spaces.push(id);
  }

  add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${str(guid())},$,$,$,${list(els)},${ref(storey)})`);
  add(`IFCRELAGGREGATES(${str(guid())},$,$,$,${ref(storey)},${list(spaces)})`);
  levelElements.push(els.length + spaces.length);
}

// Roof slab on top storey container
{
  const roofElev = LEVELS * H;
  const stPl = placement(bldPl, 0, 0, roofElev);
  const roofStorey = add(`IFCBUILDINGSTOREY(${str(guid())},$,'Roof',$,$,${ref(stPl)},$,$,.ELEMENT.,${num(roofElev)})`);
  storeyIds.push(roofStorey);
  const shape = boxShape(LX, LY, 0.3, S.slab);
  const id = add(
    `IFCSLAB(${str(guid())},$,'Roof slab',$,$,${ref(placement(stPl, 0, LY / 2, -0.3))},${ref(shape)},$,.ROOF.)`,
  );
  pset(id, 'Pset_SlabCommon', { IsExternal: true, LoadBearing: true, FireRating: 'REI120' });
  qto(id, 'Qto_SlabBaseQuantities', { Depth: 0.3, NetArea: LX * LY, NetVolume: LX * LY * 0.3 });
  pset(id, 'Demo_Construction', { Status: 'Planned', Phase: 'Phase 2' });
  add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${str(guid())},$,$,$,(${ref(id)}),${ref(roofStorey)})`);
}
add(`IFCRELAGGREGATES(${str(guid())},$,$,$,${ref(BUILDING)},${list(storeyIds)})`);

for (const r of relDefs) {
  add(`IFCRELDEFINESBYPROPERTIES(${str(guid())},$,$,$,${list(r.objects)},${ref(r.def)})`);
}

const header = [
  'ISO-10303-21;',
  'HEADER;',
  "FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');",
  "FILE_NAME('demo-tower.ifc','2026-12-07T00:00:00',('GeoGIS Solution Lab'),('GeoGIS Solution Lab'),'','generate-sample-ifc.mjs','Synthetic sample data');",
  "FILE_SCHEMA(('IFC4'));",
  'ENDSEC;',
  'DATA;',
];
const out = [...header, ...lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, out);
console.log(`Wrote ${OUT}: ${lines.length} entities, elements per level ${levelElements.join(',')}`);
