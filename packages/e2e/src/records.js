// Encrypts chosen fields inside JSON records and leaves the rest of the file as it is. For stores behind git-as-backend-central
// whose permission looks into records ("may tick, may add their own"): the relay keeps checking ids, authors and the clear
// fields, and cannot read the sealed ones. Clear fields, record ids and counts are visible, and not authenticated.
//
//   recordStore(store, { key, files: { 'tasks.json': { itemsKey: null, fields: ['title', 'notes'] } } })
import { Conflict } from 'git-as-backend/store';
import { b64, pad, padmeLength, random, text, unb64, unpad, utf8 } from './bytes.js';
import { IntegrityError, NotAllowed } from './errors.js';
import { importMaster, open, seal } from './seal.js';

const MIN = 64;
export const newRecordKey = () => b64(random(32));

// Length of a sealed field for a value of `bytes` bytes of JSON: what to give the relay's `maxLength`.
export const sealedLength = (bytes) => 6 + Math.ceil(((80 + Math.max(MIN, padmeLength(bytes + 1))) * 4) / 3);

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function parse(path, body, itemsKey) {
  let data;
  try { data = JSON.parse(body); } catch { throw new IntegrityError(`${path} is not JSON.`); }
  const records = itemsKey === null ? data : data?.[itemsKey] ?? {};
  if (!isObject(data) || !isObject(records)) throw new IntegrityError(`${path} does not hold records.`);
  return { data, records };
}
// Same indentation and final newline as the text it came from, so a file nobody changed compares equal.
function format(data, like) {
  const indent = like.match(/^\{\r?\n([ \t]+)"/)?.[1];
  return JSON.stringify(data, null, indent) + (like.endsWith('\n') ? '\n' : '');
}

export function recordStore(inner, { key, files: rules, plain = [], onInvalid }) {
  const master = importMaster(unb64(key));
  let snap = null;
  let written = new Map();
  const context = (path, id, field) => ['field', path, id, field];
  const ruleFor = (path) => (has(rules, path) ? rules[path] : null);
  const allowed = (path) => !!ruleFor(path) || plain.includes(path);

  const openField = async (path, id, field, value) => {
    try { return JSON.parse(text(unpad(await open(await master, context(path, id, field), value)))); }
    catch (e) { if (onInvalid) return onInvalid({ path, id, field }); throw e; }
  };
  // each(record, field) for every sealed field present, on a copy
  async function mapFields(path, body, change) {
    const { itemsKey, fields } = ruleFor(path);
    const { data, records } = parse(path, body, itemsKey);
    await Promise.all(Object.entries(records).flatMap(([id, r]) => {
      if (!isObject(r)) throw new IntegrityError(`${path}: ${id} is not a record.`);
      return fields.filter((f) => has(r, f)).map(async (f) => { r[f] = await change(id, f, r[f]); });
    }));
    return format(data, body);
  }
  const decode = (path, body) => mapFields(path, body, (id, f, v) => openField(path, id, f, v));

  // A field whose value did not change keeps its ciphertext: the relay must not see a change where there is none.
  async function encode(path, body, previous) {
    const old = previous === undefined ? {} : parse(path, previous, ruleFor(path).itemsKey).records;
    return mapFields(path, body, async (id, f, v) => {
      if (has(old, id) && isObject(old[id]) && has(old[id], f) && same(await openField(path, id, f, old[id][f]), v)) return old[id][f];
      return seal(await master, context(path, id, f), pad(utf8(JSON.stringify(v)), MIN));
    });
  }

  const makeId = (path, id) => JSON.stringify([path, id]);
  const refresh = async () => (snap = await inner.fetch());

  return {
    ...Object.fromEntries(['host', 'label', 'branch', 'folder', 'capabilities'].map((k) => [k, inner[k]])),
    repoInfo: () => inner.repoInfo(),
    ensureBranch: (o) => inner.ensureBranch(o),
    async fetch() {
      const { revision, files } = await refresh();
      return { revision, files: Object.fromEntries(Object.entries(files).filter(([p]) => allowed(p)).map(([p, id]) => [p, makeId(p, id)])) };
    },
    async read(id) {
      const [path, blob] = JSON.parse(id);
      const body = await inner.read(blob);
      return ruleFor(path) ? decode(path, body) : body;
    },
    async commit(expected, changes, message = 'Update') {
      const refused = Object.keys(changes).find((p) => !allowed(p));
      if (refused !== undefined) throw new NotAllowed(`${refused} is not set up for encryption. List it in \`files\`, or in \`plain\` to store it readable.`);
      if (snap?.revision !== expected) await refresh();
      if (snap.revision !== expected) throw new Conflict();
      const out = {};
      const plainOf = new Map();
      await Promise.all(Object.entries(changes).map(async ([path, body]) => {
        const previous = snap.files[path] === undefined ? undefined : await inner.read(snap.files[path]);
        out[path] = body === null || !ruleFor(path) ? body : await encode(path, body, previous);
        if (body !== null) plainOf.set(body, [...(plainOf.get(body) ?? []), path]);
      }));
      const revision = await inner.commit(expected, out, message);
      snap = null;
      written = new Map();
      if (inner.idOf) for (const [body, paths] of plainOf) if (paths.length === 1) written.set(body, makeId(paths[0], await inner.idOf(out[paths[0]])));
      return revision;
    },
    idOf: async (body) => written.get(body),
    ...(inner.head ? { head: () => inner.head(), prime() {} } : {}),
  };
}
