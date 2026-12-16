/**
 * Date and date-time columns between Atlas and the HTML form (bug 031).
 *
 * Atlas hydrates them into chronos `DateTime` values, while
 * `<input type="date">` and `<input type="datetime-local">` only accept their
 * own value formats and empty anything else: rendered with `String(value)`, a
 * stored date showed blank and the next save sent it back blank. The form now
 * writes each value in its control's format and the write path reads it back.
 *
 * A `datetime-local` control carries no zone. Station shows and reads it in
 * UTC — the zone atlas writes timestamps in — and says so in the field label,
 * so the same row reads the same on every machine.
 */

import type { ColumnMetadata } from "@c9up/atlas";

/** How a column's value is shown in, and read back from, the form. */
export type DateFieldKind = "date" | "datetime";

/** The zone a `datetime-local` field is shown and read in. */
export const DATETIME_FIELD_ZONE = "UTC";

/** The date or date-time kind of a column, from its declared `type`. */
export function dateFieldKind(c: ColumnMetadata): DateFieldKind | undefined {
	const type = (c.type ?? "").toString().toLowerCase();
	if (type === "date") return "date";
	if (type === "datetime" || type === "timestamp") return "datetime";
	return undefined;
}

// `YYYY-MM-DD`, then an optional `THH:mm[:ss[.fff]]`, nothing else.
const CALENDAR =
	/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/;
// An ISO 8601 date-time that names its offset.
const ZONED = /^\d{4}-\d{2}-\d{2}T[^\s]+(?:Z|[+-]\d{2}:?\d{2})$/;

/**
 * The UTC instant of a wall-clock string read as UTC, or `undefined` when it
 * is not one or names a day or time that does not exist (`2026-02-30`,
 * `25:00`), which `Date.parse` would roll over instead of refusing.
 */
function utcWallClock(
	value: string,
): { ms: number; hasTime: boolean } | undefined {
	const m = CALENDAR.exec(value);
	if (m === null) return undefined;
	const parts = m.slice(1).map((p) => (p === undefined ? 0 : Number(p)));
	const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0] =
		parts;
	const fraction = m[7] === undefined ? 0 : Number(m[7].padEnd(3, "0"));
	const date = new Date(
		Date.UTC(year, month - 1, day, hour, minute, second, fraction),
	);
	const exists =
		date.getUTCFullYear() === year &&
		date.getUTCMonth() === month - 1 &&
		date.getUTCDate() === day &&
		date.getUTCHours() === hour &&
		date.getUTCMinutes() === minute &&
		date.getUTCSeconds() === second;
	return exists
		? { ms: date.getTime(), hasTime: m[4] !== undefined }
		: undefined;
}

/** Call a zero-argument method of a value by name, structurally. */
function callMethod(value: object, name: string): unknown {
	const fn: unknown = Reflect.get(value, name);
	return typeof fn === "function" ? Reflect.apply(fn, value, []) : undefined;
}

/** The instant a stored value names, in epoch milliseconds. */
function instantOf(value: unknown): number | undefined {
	if (value instanceof Date) return value.getTime();
	if (typeof value === "object" && value !== null) {
		// A chronos (or Luxon) DateTime, recognised by shape: a copy from a
		// duplicated package is another class.
		const ms = callMethod(value, "toMillis");
		return typeof ms === "number" ? ms : undefined;
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (ZONED.test(trimmed)) return Date.parse(trimmed);
		return utcWallClock(trimmed)?.ms;
	}
	return undefined;
}

/**
 * A UTC instant as HTML's "valid normalized local date and time string":
 * seconds and milliseconds only when they are not zero.
 */
function localDateTimeString(ms: number): string {
	const iso = new Date(ms).toISOString().slice(0, -1);
	if (iso.endsWith(":00.000")) return iso.slice(0, -7);
	if (iso.endsWith(".000")) return iso.slice(0, -4);
	return iso;
}

/**
 * A stored or submitted value in the format of its form control, or `""`
 * when it names no date (the control would show it empty anyway).
 */
export function dateFieldValue(kind: DateFieldKind, value: unknown): string {
	if (kind === "date") {
		if (typeof value === "string") {
			return /^\d{4}-\d{2}-\d{2}/.exec(value.trim())?.[0] ?? "";
		}
		if (
			typeof value === "object" &&
			value !== null &&
			!(value instanceof Date)
		) {
			// A DateTime's date in its own zone: what atlas hydrated is the day.
			const date = callMethod(value, "toISODate");
			if (typeof date === "string") return date;
		}
	}
	const ms = instantOf(value);
	if (ms === undefined || !Number.isFinite(ms)) return "";
	const local = localDateTimeString(ms);
	return kind === "date" ? local.slice(0, 10) : local;
}

/**
 * The `step` a `datetime-local` value needs to be valid. The default step is
 * a minute, so a value with seconds is a step mismatch the browser refuses to
 * submit: the stored precision decides the step.
 */
export function dateTimeStep(value: string): string {
	if (value.includes(".")) return "0.001";
	return value.length > "YYYY-MM-DDTHH:mm".length ? "1" : "";
}

/**
 * Read a submitted date-column value for atlas: `YYYY-MM-DD`, from the form or
 * from an ISO date-time (its date as written, as atlas stores it). A blank
 * value is `null` (a cleared optional field); anything else is returned as it
 * came, for {@link isDateFieldValue} to refuse.
 */
export function parseDateField(value: unknown): unknown {
	if (typeof value !== "string") return value;
	const trimmed = value.trim();
	if (trimmed === "") return null;
	const day = trimmed.slice(0, 10);
	if (trimmed.length === 10 || ZONED.test(trimmed)) {
		const parsed = utcWallClock(day);
		if (parsed !== undefined && !parsed.hasTime) return day;
	}
	return value;
}

/**
 * Read a submitted date-time value for atlas: a `datetime-local` value is read
 * in {@link DATETIME_FIELD_ZONE}, an ISO string with an offset keeps its
 * instant; both become a UTC ISO instant. A blank value is `null`; anything
 * else is returned as it came, for {@link isDateTimeFieldValue} to refuse.
 */
export function parseDateTimeField(value: unknown): unknown {
	if (typeof value !== "string") return value;
	const trimmed = value.trim();
	if (trimmed === "") return null;
	const wall = utcWallClock(trimmed);
	if (wall?.hasTime === true) return new Date(wall.ms).toISOString();
	if (ZONED.test(trimmed)) {
		const ms = Date.parse(trimmed);
		const local = utcWallClock(trimmed.slice(0, 10));
		if (Number.isFinite(ms) && local !== undefined) {
			return new Date(ms).toISOString();
		}
	}
	return value;
}

/** Whether {@link parseDateField} produced a date. */
export function isDateFieldValue(value: unknown): boolean {
	return (
		typeof value === "string" &&
		/^\d{4}-\d{2}-\d{2}$/.test(value) &&
		utcWallClock(value) !== undefined
	);
}

/** Whether {@link parseDateTimeField} produced a UTC instant. */
export function isDateTimeFieldValue(value: unknown): boolean {
	return (
		typeof value === "string" &&
		/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
	);
}
