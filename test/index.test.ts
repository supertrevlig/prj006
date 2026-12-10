import { exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";

const fetchPath = (path: string) => exports.default.fetch(`https://example.com${path}`);

it("serves the game page", async () => {
	const response = await fetchPath("/");
	expect(response.status).toBe(200);
	expect(response.headers.get("content-type")).toContain("text/html");
	const html = await response.text();
	expect(html).toContain("<title>Neon Labyrinth</title>");
	expect(html).toContain("/game.js");
	expect(html).toContain("/three.min.js");
});

it("serves three.js and the game script", async () => {
	const three = await fetchPath("/three.min.js");
	expect(three.status).toBe(200);
	expect(three.headers.get("content-type")).toContain("text/javascript");
	expect(await three.text()).toContain("THREE");

	const game = await fetchPath("/game.js");
	expect(game.status).toBe(200);
	expect(await game.text()).toContain("PORTAL REACHED");
});

it("is a 404 for anything else", async () => {
	const response = await fetchPath("/missing");
	expect(response.status).toBe(404);
});

it("supports HEAD and rejects writes", async () => {
	const head = await exports.default.fetch("https://example.com/game.js", { method: "HEAD" });
	expect(head.status).toBe(200);
	expect(await head.text()).toBe("");

	const post = await exports.default.fetch("https://example.com/", { method: "POST" });
	expect(post.status).toBe(405);
	expect(post.headers.get("allow")).toBe("GET, HEAD");
});
