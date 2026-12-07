// Reads elements, storeys, property sets and quantities from an opened web-ifc model.
// Pure data extraction: no DOM, so it also runs under Node for tests.
import * as W from 'web-ifc';

export const CATEGORIES = {
  wall: { types: ['IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCCURTAINWALL'], vi: 'tường', en: 'walls' },
  door: { types: ['IFCDOOR'], vi: 'cửa đi', en: 'doors' },
  window: { types: ['IFCWINDOW'], vi: 'cửa sổ', en: 'windows' },
  column: { types: ['IFCCOLUMN'], vi: 'cột', en: 'columns' },
  beam: { types: ['IFCBEAM'], vi: 'dầm', en: 'beams' },
  slab: { types: ['IFCSLAB', 'IFCROOF'], vi: 'sàn', en: 'slabs' },
  space: { types: ['IFCSPACE'], vi: 'phòng', en: 'spaces' },
  stair: { types: ['IFCSTAIR', 'IFCSTAIRFLIGHT'], vi: 'cầu thang', en: 'stairs' },
  railing: { types: ['IFCRAILING'], vi: 'lan can', en: 'railings' },
  covering: { types: ['IFCCOVERING'], vi: 'lớp hoàn thiện', en: 'coverings' },
  member: { types: ['IFCMEMBER', 'IFCPLATE'], vi: 'thanh/tấm', en: 'members' },
  furniture: { types: ['IFCFURNISHINGELEMENT', 'IFCFURNITURE'], vi: 'nội thất', en: 'furniture' },
  mep: {
    types: ['IFCFLOWSEGMENT', 'IFCFLOWTERMINAL', 'IFCFLOWFITTING', 'IFCDUCTSEGMENT', 'IFCPIPESEGMENT', 'IFCLIGHTFIXTURE'],
    vi: 'thiết bị MEP',
    en: 'MEP elements',
  },
  other: { types: ['IFCBUILDINGELEMENTPROXY', 'IFCFOOTING', 'IFCPILE'], vi: 'cấu kiện khác', en: 'other elements' },
};

const val = (x) => {
  if (x === null || x === undefined) return null;
  if (typeof x !== 'object') return x;
  if ('value' in x && x.value !== undefined) return x.value;
  if ('_internalValue' in x) return x._internalValue;
  return null;
};
const asNumber = (x) => {
  const v = val(x);
  if (v === null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
};
const asValue = (x) => {
  const v = val(x);
  if (typeof v === 'string') {
    if (v === 'T' || v === '.T.') return true;
    if (v === 'F' || v === '.F.') return false;
    const n = Number(v);
    if (v.trim() !== '' && Number.isFinite(n) && /^-?[\d.]+(e-?\d+)?$/i.test(v.trim())) return n;
  }
  return v;
};
const ids = (vec) => {
  const out = [];
  for (let i = 0; i < vec.size(); i++) out.push(vec.get(i));
  return out;
};
const refs = (arr) => (Array.isArray(arr) ? arr.map((r) => r?.value ?? r).filter((n) => typeof n === 'number') : []);

export function extractModel(api, modelID) {
  const elements = new Map();

  // Elements by category
  for (const [category, def] of Object.entries(CATEGORIES)) {
    for (const t of def.types) {
      const code = W[t];
      if (!code) continue;
      for (const id of ids(api.GetLineIDsWithType(modelID, code))) {
        if (elements.has(id)) continue;
        const line = api.GetLine(modelID, id);
        elements.set(id, {
          id,
          category,
          ifcType: t,
          globalId: val(line.GlobalId) || '',
          name: val(line.Name) || val(line.LongName) || `${t} #${id}`,
          longName: val(line.LongName) || '',
          objectType: val(line.ObjectType) || '',
          storeyId: null,
          props: {},
          flat: {},
          qty: {},
          attrs: {
            OverallWidth: asNumber(line.OverallWidth),
            OverallHeight: asNumber(line.OverallHeight),
            PredefinedType: val(line.PredefinedType) || '',
          },
        });
      }
    }
  }

  // Storeys
  const storeys = ids(api.GetLineIDsWithType(modelID, W.IFCBUILDINGSTOREY)).map((id) => {
    const l = api.GetLine(modelID, id);
    return { id, name: val(l.Name) || val(l.LongName) || `Storey #${id}`, elevation: asNumber(l.Elevation) ?? 0 };
  });
  storeys.sort((a, b) => a.elevation - b.elevation);
  // Floor numbers: storeys at or above ground are 1..n, below ground are basements B1, B2…
  const above = storeys.filter((s) => s.elevation >= -0.5);
  const below = storeys.filter((s) => s.elevation < -0.5).reverse();
  above.forEach((s, i) => (s.number = i + 1));
  below.forEach((s, i) => (s.number = -(i + 1)));
  storeys.forEach((s) => (s.isRoof = /roof|mái|mai/i.test(s.name)));
  const storeyIds = new Set(storeys.map((s) => s.id));

  // Containment
  for (const relId of ids(api.GetLineIDsWithType(modelID, W.IFCRELCONTAINEDINSPATIALSTRUCTURE))) {
    const r = api.GetLine(modelID, relId);
    const st = val(r.RelatingStructure);
    if (!storeyIds.has(st)) continue;
    for (const e of refs(r.RelatedElements)) if (elements.has(e)) elements.get(e).storeyId = st;
  }
  for (const relId of ids(api.GetLineIDsWithType(modelID, W.IFCRELAGGREGATES))) {
    const r = api.GetLine(modelID, relId);
    const parent = val(r.RelatingObject);
    for (const e of refs(r.RelatedObjects)) {
      const el = elements.get(e);
      if (!el) continue;
      if (storeyIds.has(parent)) el.storeyId = parent;
      else if (elements.has(parent) && elements.get(parent).storeyId && !el.storeyId) el.storeyId = elements.get(parent).storeyId;
    }
  }

  // Property sets and quantities
  const defCache = new Map();
  const readDef = (defId) => {
    if (defCache.has(defId)) return defCache.get(defId);
    let out = null;
    try {
      const d = api.GetLine(modelID, defId);
      const name = val(d.Name) || `Set #${defId}`;
      const values = {};
      const quantities = {};
      for (const pid of refs(d.HasProperties)) {
        const p = api.GetLine(modelID, pid);
        const pname = val(p.Name);
        if (!pname) continue;
        if (p.NominalValue !== undefined) values[pname] = asValue(p.NominalValue);
        else if (p.EnumerationValues) values[pname] = (p.EnumerationValues || []).map(val).join(', ');
      }
      for (const qid of refs(d.Quantities)) {
        const q = api.GetLine(modelID, qid);
        const qname = val(q.Name);
        const v = asNumber(q.LengthValue ?? q.AreaValue ?? q.VolumeValue ?? q.CountValue ?? q.WeightValue ?? q.TimeValue);
        if (qname && v !== null) quantities[qname] = v;
      }
      out = { name, values, quantities };
    } catch {
      out = null;
    }
    defCache.set(defId, out);
    return out;
  };
  const apply = (el, def) => {
    if (!def) return;
    const bag = { ...def.values, ...def.quantities };
    if (!Object.keys(bag).length) return;
    el.props[def.name] = { ...(el.props[def.name] || {}), ...bag };
    for (const [k, v] of Object.entries(def.values)) if (!(k.toLowerCase() in el.flat)) el.flat[k.toLowerCase()] = v;
    for (const [k, v] of Object.entries(def.quantities)) if (!(k.toLowerCase() in el.qty)) el.qty[k.toLowerCase()] = v;
  };
  for (const relId of ids(api.GetLineIDsWithType(modelID, W.IFCRELDEFINESBYPROPERTIES))) {
    const r = api.GetLine(modelID, relId);
    const def = readDef(val(r.RelatingPropertyDefinition));
    for (const e of refs(r.RelatedObjects)) if (elements.has(e)) apply(elements.get(e), def);
  }
  // Properties inherited from type objects (common in Revit / ArchiCAD exports)
  if (W.IFCRELDEFINESBYTYPE) {
    for (const relId of ids(api.GetLineIDsWithType(modelID, W.IFCRELDEFINESBYTYPE))) {
      const r = api.GetLine(modelID, relId);
      let type;
      try {
        type = api.GetLine(modelID, val(r.RelatingType));
      } catch {
        continue;
      }
      const defs = refs(type.HasPropertySets).map(readDef);
      for (const e of refs(r.RelatedObjects)) {
        const el = elements.get(e);
        if (!el) continue;
        if (!el.objectType) el.objectType = val(type.Name) || '';
        defs.forEach((d) => apply(el, d));
      }
    }
  }

  // Fallback quantities from door/window attributes
  for (const el of elements.values()) {
    const w = el.attrs.OverallWidth;
    const h = el.attrs.OverallHeight;
    if (w && !el.qty.width) el.qty.width = w;
    if (h && !el.qty.height) el.qty.height = h;
    if (w && h && !el.qty.area) el.qty.area = w * h;
  }

  return { elements, storeys };
}

// Picks the most meaningful quantity of a kind for an element.
export function measureOf(el, kind) {
  const q = el.qty;
  const pick = (...keys) => {
    for (const k of keys) if (typeof q[k] === 'number') return q[k];
    return null;
  };
  if (kind === 'area') {
    if (el.category === 'wall') return pick('netsidearea', 'grosssidearea', 'area');
    if (el.category === 'space') return pick('netfloorarea', 'grossfloorarea', 'area');
    if (el.category === 'slab') return pick('netarea', 'grossarea', 'area');
    const k = Object.keys(q).find((x) => x.includes('area'));
    return k ? q[k] : null;
  }
  if (kind === 'volume') {
    const v = pick('netvolume', 'grossvolume', 'volume');
    if (v !== null) return v;
    const k = Object.keys(q).find((x) => x.includes('volume'));
    return k ? q[k] : null;
  }
  if (kind === 'length') return pick('length', 'perimeter');
  if (kind === 'width') return pick('width', 'overallwidth');
  if (kind === 'height') return pick('height', 'overallheight', 'depth');
  return null;
}
