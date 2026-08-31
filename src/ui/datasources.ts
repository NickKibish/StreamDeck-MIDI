/**
 * Serves the Property Inspector's dynamic dropdowns.
 *
 * `sdpi-components` drives a `datasource="X"` select by sending `{ event: "X" }` to the
 * plugin and expecting `{ event: "X", items: [...] }` back, where each item is either
 * `{ value, label?, disabled? }` or a one-level group `{ label?, children: [...] }`.
 * `value` is read as a string, so numeric settings need `value-type="number"` on the
 * component to be coerced back.
 *
 * Registered once globally rather than per action — both actions use the same dropdowns,
 * and registering twice would send two responses per request.
 */

import streamDeck from "@elgato/streamdeck";

import { isStaleRelativeTo, listDestinations, listDestinationsFresh, listSources } from "../midi/port-manager.js";

const logger = streamDeck.logger.createScope("UI");

type DataSourceRequest = { event?: string; isRefresh?: boolean };
type Item = { value: string; label?: string; disabled?: boolean };
type ItemGroup = { label?: string; children: Item[] };
type DataSourceResponse = { event: string; items: (Item | ItemGroup)[] };

const IAC_PREFIX = /^IAC Driver\s*/i;

export function registerDataSources(): void {
	streamDeck.ui.onSendToPlugin<DataSourceRequest>(async (ev) => {
		const request = ev.payload;
		if (typeof request !== "object" || request === null) return;

		switch (request.event) {
			case "getMidiPorts":
				await respond(await midiPortItems(request.isRefresh === true));
				break;
			case "getMidiSources":
				await respond(await midiSourceItems(request.isRefresh === true));
				break;
			case "getMidiChannels":
				await respond({
					event: "getMidiChannels",
					items: Array.from({ length: 16 }, (_, i) => ({
						value: String(i + 1),
						label: `Channel ${i + 1}`
					}))
				});
				break;
		}
	});
}

async function respond(payload: DataSourceResponse): Promise<void> {
	try {
		await streamDeck.ui.sendToPropertyInspector(payload);
	} catch (err) {
		logger.warn("Failed to answer property inspector", err);
	}
}

async function midiSourceItems(refresh: boolean): Promise<DataSourceResponse> {
	const names = refresh ? (await listDestinationsFresh()).sources : listSources();
	return { ...portItems(names, refresh, "No MIDI sources — enable the IAC Driver in Audio MIDI Setup"), event: "getMidiSources" };
}

async function midiPortItems(refresh: boolean): Promise<DataSourceResponse> {
	// A refresh goes out of process: this process's CoreMIDI view is frozen at startup,
	// so an in-process rescan would just return the same stale list. See port-manager.ts.
	const names = refresh ? (await listDestinationsFresh()).destinations : listDestinations();

	return portItems(names, refresh, "No MIDI destinations — enable the IAC Driver in Audio MIDI Setup");
}

function portItems(names: string[], refresh: boolean, emptyLabel: string): DataSourceResponse {
	const iac = names.filter((n) => IAC_PREFIX.test(n));
	const other = names.filter((n) => !IAC_PREFIX.test(n));
	const items: (Item | ItemGroup)[] = [];

	if (iac.length) {
		items.push({
			label: "IAC (virtual buses)",
			children: iac.map((n) => ({ label: n.replace(IAC_PREFIX, ""), value: n }))
		});
	}
	if (other.length) {
		items.push({ label: "Hardware & apps", children: other.map((n) => ({ label: n, value: n })) });
	}
	if (!items.length) {
		items.push({
			value: "",
			label: emptyLabel,
			disabled: true
		});
	}

	// If a child process can see ports we can't, the user added one after Stream Deck
	// started. Say so in the dropdown rather than leaving them to wonder why it's missing.
	if (refresh && isStaleRelativeTo(names)) {
		items.push({ value: "", label: "⚠︎ New ports found — restart Stream Deck to use them", disabled: true });
	}

	return { event: "getMidiPorts", items };
}
