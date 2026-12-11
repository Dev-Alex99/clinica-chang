import { z } from "zod";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export const jsonSchema: z.ZodType<Json> = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.number(),
    z.string(),
    z.array(jsonSchema),
    z.record(jsonSchema),
  ]),
);

/** Where a value sits inside a JSON document: object keys and array positions, outermost first. */
export type JsonPath = readonly string[];

export function isJsonObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function jsonEqual(left: Json | undefined, right: Json | undefined): boolean {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length && left.every((item, index) => jsonEqual(item, right[index]))
    );
  }
  if (isJsonObject(left) && isJsonObject(right)) {
    const leftKeys = Object.keys(left);
    return (
      leftKeys.length === Object.keys(right).length &&
      leftKeys.every((key) => key in right && jsonEqual(left[key], right[key]))
    );
  }
  return false;
}

/** The value at `path`, or undefined when some step of it is absent. */
export function jsonAt(value: Json | undefined, path: JsonPath): Json | undefined {
  let current = value;
  for (const key of path) {
    if (Array.isArray(current)) {
      current = current[Number(key)];
    } else if (isJsonObject(current)) {
      current = current[key];
    } else {
      return undefined;
    }
  }
  return current;
}

/**
 * Lists whose two sides may both append items: the merge keeps the base, then `theirs`' new items,
 * then `ours`' (Postgres enums, where `ALTER TYPE ... ADD VALUE` from either side is compatible).
 */
export type AppendOnlyList = (path: JsonPath) => boolean;

export interface ThreeWayMerge {
  readonly value: Json | undefined;
  /** Paths that both sides changed differently since `base`; `value` keeps `ours` there. */
  readonly conflicts: readonly JsonPath[];
}

function appendedItems(base: readonly Json[], list: readonly Json[]): Json[] | undefined {
  const prefixKept = base.every((item, index) => jsonEqual(item, list[index]));
  return prefixKept ? list.slice(base.length) : undefined;
}

/**
 * Three-way merge of JSON documents, as git merges lines: a value one side changed since `base`
 * wins; objects that both sides changed merge key by key; anything else both sides changed
 * differently is a conflict. An object that both sides added under the same key is a conflict as
 * a whole (two branches creating the same table), never a key-by-key blend.
 */
export function mergeJson(
  base: Json | undefined,
  ours: Json | undefined,
  theirs: Json | undefined,
  appendOnly: AppendOnlyList = () => false,
): ThreeWayMerge {
  const conflicts: JsonPath[] = [];

  function merge(
    b: Json | undefined,
    o: Json | undefined,
    t: Json | undefined,
    path: JsonPath,
  ): Json | undefined {
    if (jsonEqual(o, t) || jsonEqual(b, t)) {
      return o;
    }
    if (jsonEqual(b, o)) {
      return t;
    }
    if (isJsonObject(b) && isJsonObject(o) && isJsonObject(t)) {
      const result: JsonObject = {};
      for (const key of new Set([...Object.keys(t), ...Object.keys(o)])) {
        const value = merge(b[key], o[key], t[key], [...path, key]);
        if (value !== undefined) {
          result[key] = value;
        }
      }
      return result;
    }
    if (Array.isArray(b) && Array.isArray(o) && Array.isArray(t) && appendOnly(path)) {
      const oursAdded = appendedItems(b, o);
      const theirsAdded = appendedItems(b, t);
      if (oursAdded !== undefined && theirsAdded !== undefined) {
        return [
          ...t,
          ...oursAdded.filter((item) => !theirsAdded.some((other) => jsonEqual(item, other))),
        ];
      }
    }
    conflicts.push(path);
    return o;
  }

  return { value: merge(base, ours, theirs, []), conflicts };
}
