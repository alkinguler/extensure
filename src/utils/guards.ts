export function isDefined<Value>(value: Value | undefined): value is Value {
  return value !== undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// True when value is an object whose every named field holds a string.
export function hasStringFields<Value, FieldName extends string>(
  value: Value,
  fieldNames: readonly FieldName[],
): value is Value & Record<FieldName, string> {
  return isRecord(value) && fieldNames.every((fieldName) => typeof value[fieldName] === "string");
}

// The first item no later item beats under compare (ties keep the earlier item).
export function maxBy<Item>(
  items: readonly Item[],
  compare: (left: Item, right: Item) => number,
): Item | undefined {
  let best: Item | undefined;
  for (const item of items) {
    if (best === undefined || compare(item, best) > 0) best = item;
  }
  return best;
}
