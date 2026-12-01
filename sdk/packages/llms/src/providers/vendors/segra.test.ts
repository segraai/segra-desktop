import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSegraFetch, isProviderBalanceFailure } from "./segra";
import { getSegraAttestation } from "./segra-attest";

// The provider check (0G registration + hardware quote) has its own tests in
// segra-attest.test.ts; here it passes unless a test says otherwise.
vi.mock("./segra-attest", () => ({ getSegraAttestation: vi.fn() }));
const attest = vi.mocked(getSegraAttestation);
const TRUSTED = {
	provider: "0xprovider",
	model: "m",
	url: "https://provider.test",
	architecture: "model-in-tee" as const,
	trusted: true,
	verdict: "The model runs inside attested secure hardware.",
	responseSigner: "0x0000000000000000000000000000000000000001",
	checks: [],
	checkedAt: 0,
};
beforeEach(() => {
	attest.mockReset();
	attest.mockResolvedValue(TRUSTED);
});

const BASE = "https://segra.test/api/app/v1";
const KEY = "sk-segra-test";

function sse(chunks: unknown[]): Response {
	const body = `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`;
	return new Response(body, {
		status: 200,
		headers: { "content-type": "text/event-stream", "zg-res-key": "chat-1" },
	});
}

function fakeServer(options: { providerStatus?: number[] } = {}) {
	const providerStatus = [...(options.providerStatus ?? [])];
	let minted = 0;
	const calls: { url: string; auth: string | null; body: string }[] = [];
	const fetchImpl = vi.fn(
		async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const headers = new Headers(init?.headers);
			const body = typeof init?.body === "string" ? init.body : "";
			calls.push({ url, auth: headers.get("authorization"), body });
			if (url === `${BASE}/session`) {
				minted += 1;
				return Response.json({
					provider: "0xprovider",
					endpoint: "https://provider.test/v1/proxy",
					model: JSON.parse(body).model,
					token: `token-${minted}`,
					expiresAt: Date.now() + 15 * 60_000,
				});
			}
			if (url === `${BASE}/usage`) return new Response(null, { status: 204 });
			if (url.includes("/signature/")) {
				// A dummy signature: the reply check fails without retrying.
				return Response.json({ text: "a:b", signature: "0x00" });
			}
			if (url.startsWith("https://provider.test/")) {
				const status = providerStatus.shift() ?? 200;
				if (status !== 200) return new Response("unauthorized", { status });
				return sse([
					{ choices: [{ delta: { content: "hi" } }] },
					{ choices: [], usage: { prompt_tokens: 12, completion_tokens: 3 } },
				]);
			}
			return new Response("not found", { status: 404 });
		},
	);
	return { fetchImpl, calls, minted: () => minted };
}

const chat = (fetchFn: typeof fetch, model: string, key = KEY) =>
	fetchFn(`${BASE}/chat/completions`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${key}`,
			"content-type": "application/json",
		},
		body: JSON.stringify({ model, stream: true, messages: [] }),
	});

describe("createSegraFetch", () => {
	it("sends model calls to the minted provider endpoint with the provider token", async () => {
		const server = fakeServer();
		const segraFetch = createSegraFetch(server.fetchImpl as never, BASE);
		const response = await chat(segraFetch, "glm-5", "sk-segra-a");
		expect(await response.text()).toContain('"hi"');

		const providerCall = server.calls.find((c) =>
			c.url.startsWith("https://provider.test/"),
		);
		expect(providerCall?.url).toBe(
			"https://provider.test/v1/proxy/chat/completions",
		);
		expect(providerCall?.auth).toBe("Bearer token-1");
		// The Segra key only ever goes to the Segra server.
		for (const call of server.calls) {
			if (call.auth === "Bearer sk-segra-a")
				expect(call.url.startsWith(BASE)).toBe(true);
		}
	});

	it("reuses a session per model and reports token counts only", async () => {
		const server = fakeServer();
		const segraFetch = createSegraFetch(server.fetchImpl as never, BASE);
		await (await chat(segraFetch, "glm-5", "sk-segra-b")).text();
		await (await chat(segraFetch, "glm-5", "sk-segra-b")).text();
		await vi.waitFor(() =>
			expect(
				server.calls.filter((c) => c.url === `${BASE}/usage`),
			).toHaveLength(2),
		);
		expect(server.minted()).toBe(1);
		const report = JSON.parse(
			server.calls.find((c) => c.url === `${BASE}/usage`)!.body,
		);
		expect(report).toEqual({
			provider: "0xprovider",
			model: "glm-5",
			chatId: "chat-1",
			inputTokens: 12,
			outputTokens: 3,
			verification: "failed",
		});
	});

	it("sends the model the server picked for the default alias", async () => {
		const server = fakeServer();
		const resolving = vi.fn(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				if (String(input) === `${BASE}/session`) {
					return Response.json({
						provider: "0xprovider",
						endpoint: "https://provider.test/v1/proxy",
						model: "glm-5",
						token: "token-x",
						expiresAt: Date.now() + 15 * 60_000,
					});
				}
				return server.fetchImpl(input, init);
			},
		);
		const segraFetch = createSegraFetch(resolving as never, BASE);
		await (await chat(segraFetch, "default", "sk-segra-e")).text();
		const providerCall = server.calls.find((c) =>
			c.url.startsWith("https://provider.test/"),
		);
		expect(JSON.parse(providerCall?.body ?? "{}").model).toBe("glm-5");
	});

	it("renews the session once when the provider rejects the token", async () => {
		const server = fakeServer({ providerStatus: [401] });
		const segraFetch = createSegraFetch(server.fetchImpl as never, BASE);
		const response = await chat(segraFetch, "glm-5", "sk-segra-c");
		expect(response.status).toBe(200);
		expect(server.minted()).toBe(2);
	});

	it("turns Segra errors into OpenAI-style errors", async () => {
		const fetchImpl = vi.fn(async () =>
			Response.json({ error: "You're out of credits." }, { status: 402 }),
		);
		const segraFetch = createSegraFetch(fetchImpl as never, BASE);
		const response = await chat(segraFetch, "glm-5", "sk-segra-d");
		expect(response.status).toBe(402);
		expect(await response.json()).toEqual({
			error: {
				message: "You're out of credits.",
				type: "segra_error",
				code: 402,
			},
		});
	});

	it("never sends the prompt to a provider that fails the local check", async () => {
		attest.mockResolvedValue({
			...TRUSTED,
			trusted: false,
			responseSigner: null,
			verdict: "Failed: Where the model runs.",
		});
		const server = fakeServer();
		const segraFetch = createSegraFetch(server.fetchImpl as never, BASE);
		const response = await chat(segraFetch, "glm-5", "sk-segra-f");
		expect(response.status).toBe(502);
		expect((await response.json()).error.message).toContain(
			"didn't send your message",
		);
		expect(
			server.calls.some((c) => c.url.startsWith("https://provider.test/")),
		).toBe(false);
		// The check gets the server's claims to compare against 0G, nothing more.
		expect(attest).toHaveBeenCalledWith(
			expect.objectContaining({
				provider: "0xprovider",
				endpoint: "https://provider.test/v1/proxy",
				model: "glm-5",
			}),
		);
	});

	it("asks for a key when none is configured", async () => {
		const server = fakeServer();
		const segraFetch = createSegraFetch(server.fetchImpl as never, BASE);
		const response = await chat(segraFetch, "glm-5", "");
		expect(response.status).toBe(401);
		expect(server.calls).toHaveLength(0);
	});
});

const BALANCE_ERROR =
	"insufficient balance: your locked balance is 2.01 0G, but the required minimum is 2.07 0G. Please add more funds with: 0g-compute-cli transfer-fund --provider 0x1 --amount";

describe("isProviderBalanceFailure", () => {
	it("matches the provider's balance rejection only", () => {
		expect(isProviderBalanceFailure(BALANCE_ERROR)).toBe(true);
		expect(isProviderBalanceFailure("insufficient balance in wallet")).toBe(
			false,
		);
		expect(isProviderBalanceFailure("unauthorized")).toBe(false);
	});
});

describe("createSegraFetch when the model runs dry", () => {
	// Provider answers with the balance error `rejects` times, then succeeds;
	// /me answers from `me` (the last entry repeats).
	function dryServer(rejects: number, me: object[]) {
		let left = rejects;
		let providerCalls = 0;
		let meCalls = 0;
		const fetchImpl = vi.fn(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = String(input);
				if (url === `${BASE}/session`)
					return Response.json({
						provider: "0xprovider",
						endpoint: "https://provider.test/v1/proxy",
						model: "m",
						token: "t",
						expiresAt: Date.now() + 15 * 60_000,
					});
				if (url === `${BASE}/me`)
					return Response.json(me[Math.min(meCalls++, me.length - 1)]);
				if (url === `${BASE}/usage`) return new Response(null, { status: 204 });
				if (url.includes("/signature/"))
					return Response.json({ text: "a:b", signature: "0x00" });
				if (url.startsWith("https://provider.test/")) {
					providerCalls += 1;
					if (left-- > 0) return new Response(BALANCE_ERROR, { status: 400 });
					return sse([{ choices: [{ delta: { content: "hi" } }] }]);
				}
				void init;
				return new Response("not found", { status: 404 });
			},
		);
		return { fetchImpl, providerCalls: () => providerCalls };
	}

	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("waits while rebalancing, then resends once and succeeds", async () => {
		const server = dryServer(1, [
			{ credits: 5, rebalancing: true },
			{ credits: 5, rebalancing: true },
			{ credits: 5, rebalancing: false },
		]);
		const status: boolean[] = [];
		const segraFetch = createSegraFetch(server.fetchImpl as never, BASE, {
			onStatus: (s) => status.push(s.rebalancing),
		});
		const pending = chat(segraFetch, "m", "sk-segra-dry1");
		await vi.advanceTimersByTimeAsync(40_000);
		const response = await pending;
		expect(response.status).toBe(200);
		expect(await response.text()).toContain('"hi"');
		expect(server.providerCalls()).toBe(2);
		expect(status).toEqual([true, false]);
	});

	it("throws the original error when truly out of credits", async () => {
		const server = dryServer(5, [{ credits: 0, rebalancing: false }]);
		const status: boolean[] = [];
		const segraFetch = createSegraFetch(server.fetchImpl as never, BASE, {
			onStatus: (s) => status.push(s.rebalancing),
		});
		const response = await chat(segraFetch, "m", "sk-segra-dry2");
		expect(response.status).toBe(400);
		expect(await response.text()).toBe(BALANCE_ERROR);
		expect(server.providerCalls()).toBe(1);
		expect(status).toEqual([true, false]);
	});

	it("gives up with the original error after 10 minutes", async () => {
		const server = dryServer(99, [{ credits: 5, rebalancing: true }]);
		const segraFetch = createSegraFetch(server.fetchImpl as never, BASE);
		const pending = chat(segraFetch, "m", "sk-segra-dry3");
		await vi.advanceTimersByTimeAsync(10 * 60_000 + 20_000);
		const response = await pending;
		expect(await response.text()).toBe(BALANCE_ERROR);
		expect(server.providerCalls()).toBe(1);
	});
});
