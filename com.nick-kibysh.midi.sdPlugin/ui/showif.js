/**
 * Declarative conditional visibility for sdpi-components.
 *
 * sdpi-components has no `showif`/`visible-if` of its own (checked through v4.0.1), so
 * this fills the gap. Usage:
 *
 *   <div data-showif="mode=relative">…</div>
 *   <div data-showif="mode=relative|absolute">…</div>
 *   <div data-showif="encoding!=fixed">…</div>
 *
 * It hangs off the `valuechange` event that the Persisted mixin dispatches whenever a
 * control's value changes, plus didReceiveSettings for the initial load. Both are needed:
 * Stream Deck does not echo setSettings back to the property inspector that sent it, so
 * didReceiveSettings alone would never see the user's own edits.
 */
(() => {
	const rules = [];
	const state = Object.create(null);
	const watched = new Set();

	const parse = (expr) => {
		const m = /^([\w.]+)(!?=)(.*)$/.exec(String(expr).trim());
		return m ? { setting: m[1], negate: m[2] === "!=", values: m[3].split("|") } : null;
	};

	const apply = () => {
		for (const rule of rules) {
			const current = state[rule.setting];
			const matched = rule.values.includes(current == null ? "" : String(current));
			rule.el.hidden = rule.negate ? matched : !matched;
		}
	};

	const watch = (setting) => {
		if (watched.has(setting)) return;
		watched.add(setting);
		const source = document.querySelector(`[setting="${setting}"]`);
		if (!source) return;
		state[setting] = source.value;
		source.addEventListener("valuechange", () => {
			state[setting] = source.value;
			apply();
		});
	};

	const init = () => {
		for (const el of document.querySelectorAll("[data-showif]")) {
			const rule = parse(el.getAttribute("data-showif"));
			if (rule) {
				rules.push({ ...rule, el });
				watch(rule.setting);
			}
		}
		SDPIComponents.streamDeckClient.didReceiveSettings.subscribe((ev) => {
			Object.assign(state, ev?.payload?.settings ?? {});
			apply();
		});
		apply();
	};

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", init);
	} else {
		init();
	}
})();
