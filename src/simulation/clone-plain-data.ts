/**
 * Deep copy of plain data: arrays and plain objects at any depth are copied; class instances, functions and
 * primitives are kept as they are. Equipment built from an authored scenario config copies it with this, so a
 * module writing its own state never writes into the scenario or into another station built from it (phase 51).
 */
export function clonePlainData<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(clonePlainData) as T;
  }
  if (value !== null && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clonePlainData(v)])) as T;
    }
  }

  return value;
}
