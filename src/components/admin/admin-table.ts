/*
 * Admin tables that become a stacked list when their container is narrow (DESIGN.md › Layout,
 * guide `responsive-table`): the header row hides and each cell shows its column name from
 * `data-label`. Wrap the table in an element with `TABLE_CONTAINER`.
 */

export const TABLE_CONTAINER = "@container";

export const TABLE = "w-full text-left text-sm @max-2xl:block";

export const TABLE_HEAD = "border-b border-neutral-200 text-xs text-neutral-600 @max-2xl:hidden";

export const TABLE_HEAD_CELL = "px-3 py-2 font-medium first:pl-0 last:pr-0";

export const TABLE_BODY = "divide-y divide-neutral-100 @max-2xl:block";

export const TABLE_ROW = "align-top @max-2xl:block @max-2xl:py-3";

/** A data cell; give it `data-label` with its column's name for the stacked layout. */
export const TABLE_CELL =
  "px-3 py-2.5 first:pl-0 last:pr-0 @max-2xl:flex @max-2xl:items-baseline @max-2xl:justify-between @max-2xl:gap-4 @max-2xl:px-0 @max-2xl:py-1 @max-2xl:text-right @max-2xl:before:shrink-0 @max-2xl:before:text-left @max-2xl:before:text-xs @max-2xl:before:font-medium @max-2xl:before:text-neutral-600 @max-2xl:before:content-[attr(data-label)]";

/** The first cell of a row (its name), which heads the stacked card and needs no label. */
export const TABLE_LEAD_CELL =
  "px-3 py-2.5 first:pl-0 last:pr-0 @max-2xl:block @max-2xl:px-0 @max-2xl:pt-0 @max-2xl:pb-1";

/** A cell spanning the row for loading, empty and error states. */
export const TABLE_MESSAGE_CELL = "py-4 @max-2xl:block";
