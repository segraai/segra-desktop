import {
	getPersistedProviderApiKey,
	ProviderSettingsManager,
	resolveSegraBaseUrl,
} from "@cline/core";

/**
 * The signed-in Segra user's account from `GET {segra}/me`. Signed out or
 * unreachable is a normal state: `account` is null and `signedIn` tells which.
 */
export async function fetchSegraAccount(): Promise<{
	account: unknown;
	signedIn: boolean;
	proUrl?: string;
}> {
	const manager = new ProviderSettingsManager();
	const settings = manager.getProviderSettings("segra");
	const apiKey = getPersistedProviderApiKey("segra", settings);
	if (!apiKey) return { account: null, signedIn: false };
	try {
		const response = await fetch(
			`${resolveSegraBaseUrl(settings?.baseUrl)}/me`,
			{
				headers: { authorization: `Bearer ${apiKey}` },
				signal: AbortSignal.timeout(10_000),
			},
		);
		if (!response.ok) return { account: null, signedIn: true };
		// Free Pro credits are requested on the Segra website, at the API's origin.
		const proUrl = `${new URL(resolveSegraBaseUrl(settings?.baseUrl)).origin}/pro`;
		return { account: await response.json(), proUrl, signedIn: true };
	} catch {
		return { account: null, signedIn: true };
	}
}
