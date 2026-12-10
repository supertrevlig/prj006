import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "prj006",
		compatibilityDate: "2026-12-07",
		entrypoint,
		env: {
			WORLD: bindings.text("World"),
		},
	},
});
