/**
 * @jest-environment jsdom
 */
import fs from "fs";
import path from "path";
import { findIconDefinition } from "@fortawesome/fontawesome-svg-core";
import "./icons";

// Font Awesome 5 class prefixes; "fa" is the old name of the solid style
const PREFIXES = { fa: "fas", fas: "fas", far: "far", fab: "fab" };

/**
 * Collect the icons a source file asks for, e.g. class="far fa-square".
 * @param {string} file path relative to src
 * @returns {string[][]} entries of [file, prefix, icon name]
 */
function iconsUsedIn(file) {
    const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    const icons = new Map();
    for (const [, prefix, iconName] of source.matchAll(/\b(fa[srb]?) fa-([a-z-]+)/g)) {
        icons.set(prefix + " " + iconName, [file, PREFIXES[prefix], iconName]);
    }
    return Array.from(icons.values());
}

const usedIcons = [
    ...iconsUsedIn("index.html"),
    ...iconsUsedIn("js/whiteboard.js"),
    ...iconsUsedIn("js/main.js"),
];

test("The sources use icons at all", () => {
    expect(usedIcons.length).toBeGreaterThan(20);
});

// an icon that is not registered stays an empty <i> element in the page
test.each(usedIcons)("%s: the icon %s fa-%s is registered", (file, prefix, iconName) => {
    expect(findIconDefinition({ prefix, iconName })).toBeDefined();
});

test("Replaces the icon elements of the page with SVG images", async () => {
    document.body.innerHTML = '<i class="fa fa-trash"></i>';
    let dom;
    jest.isolateModules(() => {
        dom = require("@fortawesome/fontawesome-svg-core").dom;
        require("./icons");
    });

    await dom.i2svg();

    expect(document.querySelector("svg.fa-trash")).not.toBe(null);
});
