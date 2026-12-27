import { readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const game = stripTypeScriptTypes(readFileSync("src/game.ts", "utf8"));
writeFileSync("public/game.js", game);
const app = readFileSync("public/app.js", "utf8").replace(/^import[^;]*;/, "");
writeFileSync(
	"Try-Wonderline.html",
	readFileSync("public/index.html", "utf8")
		.replace(
			'<script type="module" src="/app.js"></script>',
			() => `<script type="module">${game}\n${app}</script>`,
		)
		.replace(/<details>[\s\S]*?<\/details>/, ""),
);
