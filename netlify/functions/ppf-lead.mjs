import { createHash, createHmac, randomUUID } from "node:crypto";
// src/server/lead/adapters.ts
/** Accepts leads and sends them nowhere. Only available in preview builds. */
const mockAdapter = async () => {};
/** Sends the lead as signed JSON to a CRM, automation tool or your own endpoint. See docs/LEAD-DELIVERY.md. */
function webhookAdapter(url, secret, fetcher = fetch) {
	if (new URL(url).protocol !== "https:") throw new Error("LEAD_WEBHOOK_URL must use https");
	if (secret.length < 24) throw new Error("LEAD_WEBHOOK_SECRET must be at least 24 characters");
	return async (lead) => {
		const body = JSON.stringify(lead);
		const timestamp = Math.floor(Date.now() / 1e3).toString();
		const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
		let last = "no response";
		for (let attempt = 0; attempt < 2; attempt++) try {
			const res = await fetcher(url, {
				method: "POST",
				redirect: "error",
				body,
				signal: AbortSignal.timeout(6e3),
				headers: {
					"content-type": "application/json",
					"idempotency-key": lead.lead_id,
					"x-wraptors-timestamp": timestamp,
					"x-wraptors-signature": `sha256=${signature}`
				}
			});
			if (res.ok) return;
			last = `status ${res.status}`;
			if (res.status < 500 && res.status !== 429) break;
		} catch (error) {
			last = error instanceof Error ? error.name : "network";
		}
		throw new Error(last);
	};
}
function adapterFromEnv(env, preview) {
	if (preview) return {
		adapter: env.LEAD_MODE === "mock" ? mockAdapter : null,
		test: true
	};
	if (!env.LEAD_WEBHOOK_URL || !env.LEAD_WEBHOOK_SECRET) return {
		adapter: null,
		test: false
	};
	return {
		adapter: webhookAdapter(env.LEAD_WEBHOOK_URL, env.LEAD_WEBHOOK_SECRET),
		test: false
	};
}
// src/lib/attribution.ts
const ATTRIBUTION_KEYS = [
	"gclid",
	"gbraid",
	"wbraid",
	"utm_source",
	"utm_medium",
	"utm_campaign",
	"utm_term",
	"utm_content"
];
/** Server side: accept only known keys and sane lengths. */
function cleanAttribution(input) {
	const out = {};
	if (!input || typeof input !== "object") return out;
	const source = input;
	for (const key of ATTRIBUTION_KEYS) {
		const v = source[key];
		if (typeof v === "string" && v && v.length <= 300 && !/[<>\u0000-\u001f]/.test(v)) out[key] = v;
	}
	if (typeof source.landing_url === "string" && source.landing_url.length <= 1500 && /^https?:\/\//.test(source.landing_url)) out.landing_url = source.landing_url;
	if (typeof source.first_variation === "string" && /^[a-z-]{1,40}$/.test(source.first_variation)) out.first_variation = source.first_variation;
	return out;
}
// src/lib/lead-rules.ts
const SERVICES = [
	"clear",
	"colour",
	"full-front",
	"not-sure"
];
const FILMS = [
	"stek",
	"3m",
	"avery-dennison",
	"vzn"
];
const clean = (v, max) => typeof v === "string" ? v.normalize("NFKC").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
/** Returns +<digits> or null. `dial` is the chosen country code, used only when the number has no code of its own. */
function normalisePhone(raw, dial = "971") {
	const ascii = raw.normalize("NFKC").replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632));
	if (/[^\d\s()+.\-/]/.test(ascii)) return null;
	const hasPlus = ascii.trim().startsWith("+");
	let digits = ascii.replace(/\D/g, "");
	if (!hasPlus) {
		if (digits.startsWith("00")) digits = digits.slice(2);
		else if (!(digits.startsWith(dial) && digits.length >= dial.length + 8)) digits = dial + digits.replace(/^0+/, "");
	}
	if (digits.startsWith("9710")) digits = "971" + digits.slice(4);
	if (digits.startsWith("971")) return /^971(5\d{8}|[2-4679]\d{7})$/.test(digits) ? `+${digits}` : null;
	return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
}
function validateLead(body, now = /* @__PURE__ */ new Date()) {
	const errors = {};
	const vehicle = clean(body.vehicle, 80);
	const name = clean(body.name, 80);
	const service = clean(body.service, 20);
	const year = clean(body.year, 4);
	const wanted = clean(body.film, 20);
	const film = FILMS.includes(wanted) ? wanted : "";
	const dial = /^\d{1,4}$/.test(String(body.dial ?? "")) ? String(body.dial) : "971";
	const rawPhone = clean(body.phone, 30);
	const phone = normalisePhone(rawPhone, dial);
	if (vehicle.length < 2) errors.vehicle = "Enter the make and model, for example Porsche 911.";
	if (!SERVICES.includes(service)) errors.service = "Choose a service, or pick Not Sure.";
	if (name.length < 2) errors.name = "Enter your full name.";
	if (!rawPhone) errors.phone = "Enter your mobile or WhatsApp number.";
	else if (!phone) errors.phone = "Check the number. For example 50 123 4567 for a UAE mobile.";
	if (year && (!/^\d{4}$/.test(year) || +year < 1930 || +year > now.getFullYear() + 1)) errors.year = "Enter a four digit year, or leave this empty.";
	return {
		lead: {
			vehicle,
			service,
			film,
			name,
			phone: phone ?? "",
			year
		},
		errors
	};
}
// src/server/lead/handler.ts
const MAX_BYTES = 1e4;
const LIMIT = {
	count: 5,
	windowMs: 6e5
};
const DUPLICATE_MS = 6e5;
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), {
	status,
	headers: {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
		...headers
	}
});
const hash = (v) => createHash("sha256").update(v).digest("hex");
/** Uses only the web Request and Response types, so it runs on Node, Netlify, Vercel or Cloudflare. */
async function handleLead(request, options) {
	const now = options.now ?? Date.now;
	const log = options.log ?? (() => {});
	if (request.method !== "POST") return json(405, {
		ok: false,
		code: "method"
	}, { allow: "POST" });
	const origin = request.headers.get("origin");
	if (!origin || !options.allowedOrigins.includes(origin)) return json(403, {
		ok: false,
		code: "origin"
	});
	if (!request.headers.get("content-type")?.startsWith("application/json")) return json(415, {
		ok: false,
		code: "type"
	});
	if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return json(413, {
		ok: false,
		code: "size"
	});
	let body;
	try {
		const text = await request.text();
		if (new TextEncoder().encode(text).length > MAX_BYTES) return json(413, {
			ok: false,
			code: "size"
		});
		body = JSON.parse(text);
		if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("shape");
	} catch {
		return json(400, {
			ok: false,
			code: "json"
		});
	}
	if (await options.store.hit(`rate:${hash(options.clientKey)}`, LIMIT.windowMs, now()) > LIMIT.count) return json(429, {
		ok: false,
		code: "rate"
	}, { "retry-after": "600" });
	const elapsed = Number(body.elapsed_ms);
	if (body.company || !Number.isFinite(elapsed) || elapsed < 2e3) {
		log("lead_rejected", { reason: "spam_check" });
		return json(422, {
			ok: false,
			code: "rejected"
		});
	}
	const { lead, errors } = validateLead(body, new Date(now()));
	if (Object.keys(errors).length) return json(422, {
		ok: false,
		code: "invalid",
		errors
	});
	if (!options.adapter) {
		log("lead_not_configured", {});
		return json(503, {
			ok: false,
			code: "not_configured"
		});
	}
	const submission = typeof body.submission_id === "string" && /^[\w-]{8,64}$/.test(body.submission_id) ? body.submission_id : "";
	const keys = [`dup:${hash([
		lead.phone,
		lead.vehicle.toLowerCase(),
		lead.service
	].join("|"))}`, ...submission ? [`sub:${hash(submission)}`] : []];
	const leadId = `WD-${randomUUID()}`;
	for (const key of keys) {
		const existing = await options.store.claim(key, leadId, DUPLICATE_MS, now());
		if (existing === leadId) continue;
		if (existing.startsWith("done:")) return json(200, {
			ok: true,
			lead_id: existing.slice(5),
			duplicate: true,
			test: options.test
		});
		return json(409, {
			ok: false,
			code: "in_progress"
		}, { "retry-after": "3" });
	}
	const label = (v) => typeof v === "string" && /^[a-z-]{1,40}$/.test(v) ? v : "";
	const consent = body.consent ?? {};
	try {
		await options.adapter({
			...lead,
			lead_id: leadId,
			created_at: new Date(now()).toISOString(),
			variation: label(body.variation),
			selected_package: label(body.selected_package),
			attribution: cleanAttribution(body.attribution),
			consent: {
				analytics: consent.analytics === true,
				advertising: consent.advertising === true
			},
			test: options.test
		});
	} catch (error) {
		await Promise.all(keys.map((key) => options.store.release(key)));
		log("lead_delivery_failed", {
			lead_id: leadId,
			reason: error instanceof Error ? error.message : "unknown"
		});
		return json(502, {
			ok: false,
			code: "delivery"
		});
	}
	await Promise.all(keys.map((key) => options.store.confirm(key, `done:${leadId}`, DUPLICATE_MS, now())));
	log("lead_delivered", {
		lead_id: leadId,
		test: options.test
	});
	return json(200, {
		ok: true,
		lead_id: leadId,
		duplicate: false,
		test: options.test
	});
}
// src/server/lead/store.ts
function memoryStore(maxKeys = 5e3) {
	const hits = /* @__PURE__ */ new Map();
	const claims = /* @__PURE__ */ new Map();
	const prune = (map, now) => {
		if (map.size < maxKeys) return;
		for (const [k, v] of map) if (v.until <= now) map.delete(k);
		while (map.size >= maxKeys) map.delete(map.keys().next().value);
	};
	return {
		async hit(key, windowMs, now) {
			const current = hits.get(key);
			if (current && current.until > now) return ++current.count;
			prune(hits, now);
			hits.set(key, {
				count: 1,
				until: now + windowMs
			});
			return 1;
		},
		async claim(key, value, ttlMs, now) {
			const current = claims.get(key);
			if (current && current.until > now) return current.value;
			prune(claims, now);
			claims.set(key, {
				value,
				until: now + ttlMs
			});
			return value;
		},
		async confirm(key, value, ttlMs, now) {
			claims.set(key, {
				value,
				until: now + ttlMs
			});
		},
		async release(key) {
			claims.delete(key);
		}
	};
}
// netlify/functions/lead.ts
const store = memoryStore();
var lead_default = async (request, context) => handleLead(request, {
	...adapterFromEnv(process.env, false),
	store,
	clientKey: context.ip ?? "unknown",
	allowedOrigins: (process.env.LEAD_ALLOWED_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
	log: (event, detail) => console.log(JSON.stringify({
		event,
		...detail
	}))
});
const config = { path: "/api/lead" };
export { config, lead_default as default };
