// Steam, for the live tile: the hours of the past two weeks, and the games
// they went into, left in steam.json for the site's tile (src/lib/steam.ts,
// in forcenovas.dev). Run by .github/workflows/steam.yml every five minutes:
// Steam's profile XML has no CORS headers, and the site is static, so the
// page can't ask Steam itself.
//
// Nothing here needs a key; the profile only has to be public. A vanity
// name (steamcommunity.com/id/<vanity>) or a 64-bit id both work:
//
//   STEAM_VANITY=gaben node scripts/fetch-steam.mjs
//
// If anything fails the file is left as it was and the run ends quietly:
// the tile goes on showing the last good answer, and a broken profile
// isn't a reason to fail a scheduled job.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = resolve(
	dirname(fileURLToPath(import.meta.url)),
	"../steam.json"
);

const ID = (process.env.STEAM_VANITY || "").trim();
const UA = "forcenovas.dev steam tile (+https://forcenovas.dev)";
// the profile page only answers a browser's user agent
const BROWSER_UA =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// how many of the played games the file keeps: the tile lists three, and
// needs a fourth when it's in one of them (that one goes in the corner)
const RECENT = 6;

// the text of a tag's content, CDATA or not
const cdata = (xml, tag) => {
	const m = xml.match(
		new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`)
	);
	return m ? m[1].trim() : null;
};

// every such block in the document (a list has one of these per item)
const blocks = (xml, tag) =>
	[...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map(
		(m) => m[1]
	);

// through wsrv.nl, as the rest of the site's pictures are (siteapi's
// IMAGE_OPTIONS): no output format, so WsrvPicture picks one per browser
const wsrv = (url, quality) =>
	url
		? "https://wsrv.nl/?url=" +
			encodeURIComponent(url) +
			"&format=none&quality=" +
			quality
		: null;

const appIdOf = (link) => Number(link?.match(/\/app\/(\d+)/)?.[1]) || null;

// a game as the profile XML has it: in-game-info or mostPlayedGame
function gameOf(block, extra = {}) {
	const name = cdata(block, "gameName");
	if (!name) return null;
	const link = cdata(block, "gameLink");
	const icon = cdata(block, "gameIcon");
	// the 184×69 capsule, which keeps its shape on the tile (no cropping):
	// the profile's own art, so there's no store lookup to go stale
	const logo = cdata(block, "gameLogo");
	return {
		appId: appIdOf(link),
		name,
		url:
			link ||
			"https://store.steampowered.com/search/?term=" + encodeURIComponent(name),
		image: wsrv(logo || icon, 90),
		icon: wsrv(icon, 80),
		...extra,
	};
}

// hours, from "2,508" or "0.0"; 0 is "none" (Steam says 0.0 for nothing)
const hours = (text) => {
	const n = Number((text || "").replace(/[^\d.]/g, ""));
	return Number.isFinite(n) && n > 0 ? n : null;
};

// The game the profile is in, as the profile page says it ("Currently
// In-Game", and the game at the top of the recent list): the XML leaves
// this out more often than not. Its art comes from the recent list when
// the game is in it; the page's own capsule is a step away, so it's left.
async function inGame(profileUrl, played) {
	const res = await fetch(profileUrl, {
		headers: { "User-Agent": BROWSER_UA },
	});
	if (!res.ok) return null;
	const html = await res.text();
	const name = html.match(/profile_in_game_name"[^>]*>([^<]*)</)?.[1]?.trim();
	if (!name) return null;
	const known = played.find((g) => g.name === name);
	return {
		appId: known?.appId ?? null,
		name,
		url:
			known?.url ??
			"https://store.steampowered.com/search/?term=" + encodeURIComponent(name),
		image: known?.image ?? null,
		icon: known?.icon ?? null,
	};
}

// The vertical capsule the Steam library shows for a game (600×900),
// which the profile page doesn't have. Not every game has one (small
// ones often don't): the tile keeps the wide capsule when it doesn't.
async function cover(appId) {
	if (!appId) return null;
	for (const url of [
		`https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900.jpg`,
		`https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/library_600x900.jpg`,
	]) {
		const head = await fetch(url, {
			method: "HEAD",
			headers: { "User-Agent": UA },
		});
		if (head.ok) return wsrv(url, 85);
	}
	return null;
}

async function main() {
	if (!ID) {
		console.warn("steam: STEAM_VANITY is not set, nothing to fetch");
		return;
	}

	const url = /^\d{17}$/.test(ID)
		? `https://steamcommunity.com/profiles/${ID}/?xml=1`
		: `https://steamcommunity.com/id/${ID}/?xml=1`;
	const res = await fetch(url, { headers: { "User-Agent": UA } });
	const xml = await res.text();
	if (!res.ok) throw new Error(`steam ${res.status}`);
	const error = cdata(xml, "error");
	if (error) throw new Error(error);

	const privateProfile = cdata(xml, "privacyState") !== "public";
	const id64 = cdata(xml, "steamID64");
	const customURL = cdata(xml, "customURL");

	// Steam lists these by the time played in the past two weeks, not by
	// the time on record: they're the games it played lately, which is
	// what the tile is after. (hoursPlayed is the past two weeks,
	// hoursOnRecord the total.)
	const played = privateProfile
		? []
		: blocks(xml, "mostPlayedGame")
				.map((block) =>
					gameOf(block, {
						hours: hours(cdata(block, "hoursOnRecord")),
						hours2Weeks: hours(cdata(block, "hoursPlayed")),
					})
				)
				.filter(Boolean);

	// The XML only says what it's in when the profile does, and often it
	// doesn't (Steam's "Currently In-Game" is on the profile page, and not
	// in the XML): the page is asked as well, and whichever answers wins.
	const [ingame] = blocks(xml, "in-game-info");
	const nowPlaying =
		privateProfile || !id64
			? null
			: (gameOf(ingame ?? "") ??
				(await inGame(
					customURL
						? `https://steamcommunity.com/id/${customURL}/`
						: `https://steamcommunity.com/profiles/${id64}/`,
					played
				)));

	// what it's in gets the library's vertical capsule, when there is one
	if (nowPlaying) nowPlaying.cover = await cover(nowPlaying.appId);

	// the past two weeks, all told: the sum of what it played (the
	// profile's own hoursPlayed2Wk is 0.0 on profiles that have the games
	// listed, so it can't be the one to trust)
	const total2Weeks = played.reduce((sum, g) => sum + (g.hours2Weeks || 0), 0);

	const out = {
		fetchedAt: new Date().toISOString(),
		profile: {
			id64,
			name: cdata(xml, "steamID"),
			url: customURL
				? `https://steamcommunity.com/id/${customURL}`
				: `https://steamcommunity.com/profiles/${id64}`,
			avatar: wsrv(cdata(xml, "avatarFull"), 80),
			// (the XML goes on saying "online" while it's in a game)
			state: nowPlaying ? "in-game" : cdata(xml, "onlineState"),
			stateMessage: cdata(xml, "stateMessage"),
			memberSince: cdata(xml, "memberSince"),
			hours2Weeks:
				total2Weeks > 0 ? total2Weeks : hours(cdata(xml, "hoursPlayed2Wk")),
			private: privateProfile,
		},
		nowPlaying,
		recent: played.slice(0, RECENT),
	};

	// only when something changed: the stamp is when the data last did, not
	// when this last ran, so a quiet half hour isn't a commit
	let previous = null;
	try {
		previous = JSON.parse(await readFile(OUT, "utf8"));
	} catch {}
	if (previous) {
		const strip = (v) => {
			const { fetchedAt, ...rest } = v;
			return JSON.stringify(rest);
		};
		if (strip(previous) === strip(out)) {
			console.log("steam: unchanged");
			return;
		}
	}

	await mkdir(dirname(OUT), { recursive: true });
	await writeFile(OUT, JSON.stringify(out, null, "\t") + "\n");
	console.log(
		`steam: ${out.nowPlaying ? "playing " + out.nowPlaying.name : "not playing"}` +
			` (${out.recent.length} recent, ${out.profile.hours2Weeks ?? 0} h past 2 weeks)`
	);
}

main().catch((e) => {
	console.warn("steam: " + (e?.message ?? e));
});
