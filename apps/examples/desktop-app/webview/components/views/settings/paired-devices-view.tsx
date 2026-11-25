"use client";

import { CircleAlert } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { desktopClient } from "@/lib/desktop-client";
import { PageFrame, PageHeader } from "../page-layout";

type MobileAddress = { address: string; name?: string };
type MobileStatus = {
	enabled: boolean;
	addresses: string[];
	availableAddresses: MobileAddress[];
	devices: { id: string; name: string }[];
	pending: { requestId: string; name: string; code: string }[];
	error?: string;
};
type MobileInvite = {
	v: number;
	urls: string[];
	pin: string;
	invitation: string;
};

const INVITE_TTL_MS = 5 * 60 * 1000;

function isTailscale(address: string): boolean {
	const [a, b] = address.split(".").map(Number);
	return a === 100 && b >= 64 && b <= 127;
}

function addressLabel({ address, name }: MobileAddress): string {
	return [
		address,
		name ? `(${name})` : "",
		isTailscale(address) ? "Tailscale" : "",
	]
		.filter(Boolean)
		.join(" ");
}

function formatCountdown(ms: number): string {
	const s = Math.max(0, Math.ceil(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function PairedDevicesContent() {
	const [status, setStatus] = useState<MobileStatus | null>(null);
	const [selected, setSelected] = useState<string[]>([]);
	const [invite, setInvite] = useState<{
		data: MobileInvite;
		expires: number;
	} | null>(null);
	const [now, setNow] = useState(() => Date.now());
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [revokeTarget, setRevokeTarget] = useState<{
		id: string;
		name: string;
	} | null>(null);

	const call = useCallback(
		async <T,>(command: string, args?: Record<string, unknown>) => {
			setError(null);
			try {
				return await desktopClient.invoke<T>(command, args);
			} catch (e) {
				setError(e instanceof Error ? e.message : String(e));
				return null;
			}
		},
		[],
	);

	const run = async (command: string, args?: Record<string, unknown>) => {
		setBusy(true);
		const next = await call<MobileStatus>(command, args);
		if (next) setStatus(next);
		setBusy(false);
		return next;
	};

	// Poll faster while the QR is open so a pending phone request shows up quickly.
	useEffect(() => {
		const load = () =>
			void call<MobileStatus>("mobile_status").then((s) => s && setStatus(s));
		load();
		const id = setInterval(load, invite ? 2000 : 5000);
		if (!invite) return () => clearInterval(id);
		const tick = setInterval(() => setNow(Date.now()), 1000);
		return () => {
			clearInterval(id);
			clearInterval(tick);
		};
	}, [invite, call]);

	const newCode = async () => {
		setBusy(true);
		const data = await call<MobileInvite>("mobile_invite");
		if (data) setInvite({ data, expires: Date.now() + INVITE_TTL_MS });
		setBusy(false);
	};

	const decide = async (command: string, requestId: string) => {
		await run(command, { requestId });
		setInvite(null);
	};

	const remaining = invite ? invite.expires - now : 0;
	const available = status?.availableAddresses ?? [];

	return (
		<PageFrame>
			<PageHeader
				title="Paired devices"
				description="Control Segra Desktop from a phone on your network."
			/>
			{error || status?.error ? (
				<Alert className="mb-5" variant="destructive">
					<CircleAlert />
					<AlertTitle>Phone control error</AlertTitle>
					<AlertDescription>{error ?? status?.error}</AlertDescription>
				</Alert>
			) : null}

			{status?.enabled ? (
				<div className="space-y-5">
					<Card>
						<CardHeader>
							<CardTitle>Phone control is on</CardTitle>
							<CardDescription>
								Listening on {status.addresses.join(", ") || "no addresses"}. On
								Linux, allow TCP port 3137 in your firewall (e.g. sudo ufw allow
								3137/tcp).
							</CardDescription>
						</CardHeader>
						<CardContent className="flex gap-2">
							<Button disabled={busy} onClick={() => void newCode()}>
								Pair a phone
							</Button>
							<Button
								disabled={busy}
								onClick={() => {
									setInvite(null);
									void run("mobile_disable");
								}}
								variant="outline"
							>
								Turn off
							</Button>
						</CardContent>
					</Card>

					{invite ? (
						<Card>
							<CardHeader>
								<CardTitle>Scan with the Segra phone app</CardTitle>
								<CardDescription>
									{remaining > 0
										? `Code expires in ${formatCountdown(remaining)}.`
										: "This code has expired."}
								</CardDescription>
							</CardHeader>
							<CardContent className="space-y-4">
								{remaining > 0 ? (
									<div role="img" aria-label="QR code for pairing a phone">
										<QRCodeSVG
											bgColor="#ffffff"
											fgColor="#000000"
											marginSize={2}
											size={208}
											value={JSON.stringify(invite.data)}
										/>
									</div>
								) : null}
								{status.pending.map((p) => (
									<Alert key={p.requestId}>
										<AlertTitle>{p.name} wants to pair</AlertTitle>
										<AlertDescription>
											<p>
												Confirm the phone shows{" "}
												<span className="font-mono font-semibold">
													{p.code}
												</span>
											</p>
											<div className="mt-2 flex gap-2">
												<Button
													disabled={busy}
													onClick={() =>
														void decide("mobile_confirm", p.requestId)
													}
													size="sm"
												>
													Confirm
												</Button>
												<Button
													disabled={busy}
													onClick={() =>
														void decide("mobile_reject", p.requestId)
													}
													size="sm"
													variant="outline"
												>
													Reject
												</Button>
											</div>
										</AlertDescription>
									</Alert>
								))}
								<div className="flex gap-2">
									<Button
										disabled={busy}
										onClick={() => void newCode()}
										variant="outline"
									>
										New code
									</Button>
									<Button onClick={() => setInvite(null)} variant="ghost">
										Close
									</Button>
								</div>
							</CardContent>
						</Card>
					) : null}

					<Card>
						<CardHeader>
							<CardTitle>Paired phones</CardTitle>
						</CardHeader>
						<CardContent className="space-y-2">
							{status.devices.length === 0 ? (
								<p className="text-sm text-muted-foreground">
									No phones paired yet.
								</p>
							) : (
								status.devices.map((d) => (
									<div
										className="flex items-center justify-between gap-3"
										key={d.id}
									>
										<span className="truncate text-sm">{d.name}</span>
										<Button
											aria-label={`Revoke ${d.name}`}
											onClick={() => setRevokeTarget(d)}
											size="sm"
											variant="outline"
										>
											Revoke
										</Button>
									</div>
								))
							)}
						</CardContent>
					</Card>
				</div>
			) : (
				<Card>
					<CardHeader>
						<CardTitle>Phone control is off</CardTitle>
						<CardDescription>
							Choose which network addresses a phone may reach this computer on.
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-3">
						{available.map((a) => (
							<div className="flex items-center gap-2" key={a.address}>
								<Checkbox
									checked={selected.includes(a.address)}
									id={`mobile-addr-${a.address}`}
									onCheckedChange={(on) =>
										setSelected((cur) =>
											on
												? [...cur, a.address]
												: cur.filter((x) => x !== a.address),
										)
									}
								/>
								<Label htmlFor={`mobile-addr-${a.address}`}>
									{addressLabel(a)}
									{isTailscale(a.address) ? (
										<Badge variant="outline">Tailscale</Badge>
									) : null}
								</Label>
							</div>
						))}
						<Button
							disabled={busy || selected.length === 0}
							onClick={() => void run("mobile_enable", { addresses: selected })}
						>
							Turn on phone control
						</Button>
					</CardContent>
				</Card>
			)}

			<AlertDialog
				onOpenChange={(open) => !open && setRevokeTarget(null)}
				open={revokeTarget !== null}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Revoke {revokeTarget?.name}?</AlertDialogTitle>
						<AlertDialogDescription>
							This phone will no longer be able to control Segra Desktop.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							onClick={() =>
								revokeTarget &&
								void run("mobile_revoke", { deviceId: revokeTarget.id })
							}
						>
							Revoke
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</PageFrame>
	);
}
