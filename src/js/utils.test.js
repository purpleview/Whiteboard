/**
 * @jest-environment jsdom
 */
import { computeDist, getCurrentTimeMs, getSubDir } from "./utils";

describe("computeDist", () => {
    test("Computes the euclidean distance", () => {
        expect(computeDist({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
        expect(computeDist({ x: -1, y: -1 }, { x: 2, y: 3 })).toBe(5);
    });

    test("Is 0 for the same point", () => {
        expect(computeDist({ x: 2, y: 2 }, { x: 2, y: 2 })).toBe(0);
    });
});

describe("getCurrentTimeMs", () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    test("Returns the milliseconds since 1970", () => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date("2026-01-01T00:00:00Z"));

        expect(getCurrentTimeMs()).toBe(Date.UTC(2026, 0, 1));
    });
});

describe("getSubDir", () => {
    afterEach(() => {
        window.history.replaceState({}, "", "/");
    });

    test("Is empty for a page at the server root", () => {
        window.history.replaceState({}, "", "/?whiteboardid=abc");

        expect(getSubDir()).toBe("");
    });

    test("Is the folder of the page behind a reverse proxy", () => {
        window.history.replaceState({}, "", "/apps/whiteboard/?whiteboardid=abc");

        expect(getSubDir()).toBe("/apps/whiteboard");
    });

    test.each([
        ["the query", "/apps/whiteboard/?whiteboardid=abc&title=a/b", "/apps/whiteboard"],
        ["the query of a page at the server root", "/?title=a/b", ""],
        ["the fragment", "/apps/whiteboard/#a/b", "/apps/whiteboard"],
    ])("Ignores a slash in %s", (description, address, subDir) => {
        window.history.replaceState({}, "", address);

        expect(getSubDir()).toBe(subDir);
    });

    test("Leaves out the file name of the page", () => {
        window.history.replaceState({}, "", "/whiteboard/index.html");

        expect(getSubDir()).toBe("/whiteboard");
    });
});
