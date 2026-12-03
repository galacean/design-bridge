/** Checks whether a value is a non-null plain record object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

/** Deep-clones JSON-compatible values while dropping `undefined` object properties. */
export function normalizeJSONValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((entry: unknown) => normalizeJSONValue(entry)) as T;
  }
  if (isRecord(value)) {
    const normalized: Record<string, unknown> = {};

    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) {
        normalized[key] = normalizeJSONValue(entry);
      }
    }

    return normalized as T;
  }

  return value;
}

/** Deep value equality over JSON-compatible primitives, arrays, and records. */
export function isJSONValueEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((entry, index) => isJSONValueEqual(entry, right[index]));
  }
  if (!isRecord(left) || !isRecord(right)) {
    return false;
  }

  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();

  return leftKeys.length === rightKeys.length && leftKeys.every(
    (key, index) => key === rightKeys[index] && isJSONValueEqual(left[key], right[key]),
  );
}
