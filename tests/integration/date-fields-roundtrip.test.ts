/**
 * Date and date-time columns on the edit form (bug 031). Atlas hydrates them
 * into chronos DateTime values, and the form wrote `String(value)` into
 * `<input type="date">` and `<input type="datetime-local">`: a full ISO instant
 * is neither control's value format, so the browser showed both empty and the
 * next save sent them back blank. The form now renders each in its control's
 * format, the date-time in UTC, and the write path reads them back the same way.
 */
import "reflect-metadata";
import { BaseEntity, Column, column, Entity, PrimaryKey } from "@c9up/atlas";
import { beforeEach, describe, expect, it } from "vitest";
import { resetStationProviderFlags } from "../../src/warnedOnce.js";
import { bootStation, buildCtx, buildTableDb } from "../__helpers__/harness.js";

@Entity("posts")
class Post extends BaseEntity {
	@PrimaryKey() declare id: number;
	@Column() declare title: string;
	@column.date({ type: "date", nullable: true }) declare publishedOn: unknown;
	@column.dateTime({ type: "timestamp", nullable: true })
	declare publishedAt: unknown;
}

/** The `value` attribute of the input named `name`, as the page ships it. */
function inputValue(html: string, name: string): string {
	const tag = html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`));
	if (tag === null) throw new Error(`no input named ${name}`);
	return tag[0].match(/value="([^"]*)"/)?.[1] ?? "";
}

/** The `step` attribute of the input named `name`, if any. */
function inputStep(html: string, name: string): string | undefined {
	const tag = html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`));
	return tag?.[0].match(/step="([^"]*)"/)?.[1];
}

// HTML's value formats: a "valid date string" and a "valid normalized local
// date and time string" (seconds and fraction only when not zero).
const DATE_VALUE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_DATETIME_VALUE =
	/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/;

/**
 * What a browser submits for the field: HTML's value sanitization empties a
 * date or datetime-local input whose value is not in the control's format.
 */
function submitted(html: string, name: string, format: RegExp): string {
	const value = inputValue(html, name);
	return format.test(value) ? value : "";
}

async function boot(seed: Record<string, unknown>) {
	const table = buildTableDb([{ id: 1, title: "Hello", ...seed }]);
	const station = await bootStation({
		db: table.db,
		resources: [{ entity: Post }],
	});
	return { table, ...station };
}

async function editPage(
	find: Awaited<ReturnType<typeof boot>>["find"],
): Promise<string> {
	const { ctx, res } = buildCtx({ params: { id: "1" } });
	await find("get", "/admin/posts/:id/edit").handler(ctx);
	expect(res.status ?? 200).toBe(200);
	return String(res.body);
}

async function update(
	find: Awaited<ReturnType<typeof boot>>["find"],
	body: Record<string, string>,
): Promise<number | undefined> {
	const { ctx, res } = buildCtx({ params: { id: "1" }, body });
	ctx.session = {
		flash() {},
		flashAll() {},
		flashMessages: { all: () => ({}) },
	};
	await find("put", "/admin/posts/:id").handler(ctx);
	return res.status;
}

describe("station > date fields on the edit form (bug 031)", () => {
	beforeEach(() => resetStationProviderFlags());

	it("prefills a stored date and date-time in their controls' formats", async () => {
		const { find } = await boot({
			published_on: "2026-12-16",
			published_at: "2026-12-16T14:30:00.000Z",
		});
		const html = await editPage(find);

		expect(inputValue(html, "publishedOn")).toMatch(DATE_VALUE);
		expect(inputValue(html, "publishedOn")).toBe("2026-12-16");
		expect(inputValue(html, "publishedAt")).toMatch(LOCAL_DATETIME_VALUE);
		expect(inputValue(html, "publishedAt")).toBe("2026-12-16T14:30");
		expect(html).toContain("Published At (UTC)");
	});

	it("keeps both values when the form is saved unchanged", async () => {
		const { find, table } = await boot({
			published_on: "2026-12-16",
			published_at: "2026-12-16T14:30:00.000Z",
		});
		const html = await editPage(find);

		const status = await update(find, {
			title: inputValue(html, "title"),
			publishedOn: submitted(html, "publishedOn", DATE_VALUE),
			publishedAt: submitted(html, "publishedAt", LOCAL_DATETIME_VALUE),
		});

		expect(status).toBe(302);
		const row = table.rows.get(1);
		expect(row?.published_on).toBe("2026-12-16");
		expect(Date.parse(String(row?.published_at))).toBe(
			Date.parse("2026-12-16T14:30:00Z"),
		);
	});

	it("keeps seconds and milliseconds, with a step that accepts them", async () => {
		const { find, table } = await boot({
			published_at: "2026-12-16T14:30:05.250Z",
		});
		const html = await editPage(find);

		expect(inputValue(html, "publishedAt")).toBe("2026-12-16T14:30:05.250");
		expect(inputStep(html, "publishedAt")).toBe("0.001");
		await update(find, {
			title: "Hello",
			publishedAt: submitted(html, "publishedAt", LOCAL_DATETIME_VALUE),
		});
		expect(Date.parse(String(table.rows.get(1)?.published_at))).toBe(
			Date.parse("2026-12-16T14:30:05.250Z"),
		);
	});

	it("reads a submitted date-time as UTC", async () => {
		const { find, table } = await boot({});

		expect(
			await update(find, { title: "Hello", publishedAt: "2026-12-16T09:05" }),
		).toBe(302);
		expect(table.rows.get(1)?.published_at).toBe("2026-12-16T09:05:00.000Z");
	});

	it("clears an emptied optional date instead of failing the save", async () => {
		const { find, table } = await boot({
			published_on: "2026-12-16",
			published_at: "2026-12-16T14:30:00.000Z",
		});

		expect(
			await update(find, { title: "Hello", publishedOn: "", publishedAt: "" }),
		).toBe(302);
		expect(table.rows.get(1)?.published_on).toBeNull();
		expect(table.rows.get(1)?.published_at).toBeNull();
	});

	it("refuses a value that is not a date with a 422, not a crash", async () => {
		const { find, table } = await boot({ published_on: "2026-12-16" });

		for (const publishedOn of ["2026-02-30", "16/12/2026", "tomorrow"]) {
			const { ctx, res } = buildCtx({
				params: { id: "1" },
				body: { title: "Hello", publishedOn },
			});
			await find("put", "/admin/posts/:id").handler(ctx);
			expect(res.status).toBe(422);
			expect(res.body).toContain("must be a date (YYYY-MM-DD)");
		}
		const { ctx, res } = buildCtx({
			params: { id: "1" },
			body: { title: "Hello", publishedAt: "2026-12-16T25:00" },
		});
		await find("put", "/admin/posts/:id").handler(ctx);
		expect(res.status).toBe(422);
		expect(table.rows.get(1)?.published_on).toBe("2026-12-16");
	});
});
