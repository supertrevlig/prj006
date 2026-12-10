import page from "./page.html?raw";
import game from "./game.js?raw";
import three from "./three.min.js?raw";

const types: Record<string, string> = {
	"/": "text/html; charset=utf-8",
	"/index.html": "text/html; charset=utf-8",
	"/game.js": "text/javascript; charset=utf-8",
	"/three.min.js": "text/javascript; charset=utf-8",
};

export default {
	fetch(request: Request): Response {
		if (request.method !== "GET" && request.method !== "HEAD") {
			return new Response("Method not allowed", {
				status: 405,
				headers: { "content-type": "text/plain; charset=utf-8", allow: "GET, HEAD" },
			});
		}

		const { pathname } = new URL(request.url);
		const contentType = types[pathname];
		if (!contentType)
			return new Response("Not found", {
				status: 404,
				headers: { "content-type": "text/plain; charset=utf-8" },
			});

		const body = pathname === "/game.js" ? game : pathname === "/three.min.js" ? three : page;
		return new Response(request.method === "HEAD" ? null : body, {
			headers: {
				"content-type": contentType,
				"cache-control": "no-cache",
				"x-content-type-options": "nosniff",
			},
		});
	},
} satisfies ExportedHandler;
