import { describe, expect, it } from "vitest";
import {
	isCredentialFailure,
	segraBillingFailure,
} from "@/hooks/chat-session/helpers";
import { formatRunError } from "./run-error";

describe("formatRunError", () => {
	it.each([
		"API key expired",
		"The run failed because the API key expired",
		"The run failed: Unauthorized",
	])("adds guidance exactly once for %s", (detail) => {
		const auth = { providerId: "openrouter" };
		const formatted = formatRunError(detail, "openrouter", auth);
		expect(formatted).toContain("Settings → Providers");
		expect(formatted.match(/The run failed/g)).toHaveLength(1);
		expect(formatRunError(formatted, "openrouter", auth)).toBe(formatted);
	});
	it("does not suggest changing credentials for a token limit", () => {
		expect(
			formatRunError("The run failed: maximum context tokens exceeded"),
		).not.toContain("Settings");
	});
});

it.each([
	"session expired",
	"not logged in",
	"Please /login",
	"Please authenticate",
])("preserves CLI guidance for %s", (detail) => {
	const auth = { providerId: "claude-code", localCli: { command: "claude" } };
	const text = formatRunError(detail, "claude-code", auth);
	expect(text).toContain("`claude` CLI");
	expect(text).not.toContain("Settings");
	expect(formatRunError(text, "claude-code", auth)).toBe(text);
});

it("uses neutral guidance when restored errors have no auth metadata", () => {
	const text = formatRunError("session expired", "claude-code");
	expect(text).toContain("your provider's authentication method");
	expect(text).not.toContain("Settings");
	expect(formatRunError(text, "claude-code")).toBe(text);
});

describe("provider balance failure", () => {
	const raw =
		"The run failed: validate request: insufficient balance: your locked balance is 5.220290 0G, but the required minimum is 5.286782 0G (breakdown: minimum reserve 1.000000 0G + unsettled fees 4.286782 0G + current request fee 0.000000 0G). Please add more funds with: 0g-compute-cli transfer-fund --provider 0x2161583F7Ba3A01C011987e418f8cE957649348c --amount";
	it("becomes a friendly, stable notice", () => {
		const text = formatRunError(raw, "segra");
		expect(text).toBe("You're out of credits for this model.");
		expect(text).not.toMatch(/0G|0x|0g-compute-cli|The run failed/);
		expect(formatRunError(text, "segra")).toBe(text);
		expect(segraBillingFailure(text)?.kind).toBe("out_of_credits");
		expect(isCredentialFailure(text)).toBe(false);
	});
	it("treats the server's unfunded-model answer the same way", () => {
		const text = formatRunError(
			"The run failed: There are no credits ready for this model.",
			"segra",
		);
		expect(text).toBe("You're out of credits for this model.");
	});
});
