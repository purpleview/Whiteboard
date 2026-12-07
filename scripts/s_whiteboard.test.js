const fs = require("fs");
const os = require("os");
const path = require("path");

beforeEach(() => {
    jest.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
});

describe("in memory", () => {
    const s_whiteboard = require("./s_whiteboard");

    beforeEach(() => {
        jest.spyOn(fs, "unlink");
    });

    afterEach(() => {
        // without the file database nothing is deleted, not even for "clear"
        expect(fs.unlink).not.toHaveBeenCalled();
    });

    function draw(wid, username, drawId, extra = {}) {
        s_whiteboard.handleEventsAndData({ t: "pen", wid, username, drawId, d: [1, 2], ...extra });
    }

    test("Stores a drawing event without the whiteboard id", () => {
        const wid = "mem-store";

        s_whiteboard.handleEventsAndData({ t: "rect", wid, username: "anna", d: [1, 2, 3, 4] });

        expect(s_whiteboard.loadStoredData(wid)).toEqual([
            { t: "rect", username: "anna", d: [1, 2, 3, 4] },
        ]);
    });

    // every object has members of these names: they must be whiteboards like any other
    test.each(["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"])(
        "Stores, undoes and redoes on a whiteboard with the id %p",
        (wid) => {
            expect(s_whiteboard.loadStoredData(wid)).toEqual([]);

            draw(wid, "anna", 1);
            expect(s_whiteboard.loadStoredData(wid)).toHaveLength(1);

            s_whiteboard.handleEventsAndData({ t: "undo", wid, username: "anna" });
            expect(s_whiteboard.loadStoredData(wid)).toEqual([]);

            s_whiteboard.handleEventsAndData({ t: "redo", wid, username: "anna" });
            expect(s_whiteboard.loadStoredData(wid)).toHaveLength(1);

            s_whiteboard.handleEventsAndData({ t: "clear", wid });
            expect(s_whiteboard.loadStoredData(wid)).toEqual([]);
        }
    );

    test("Does not store events that are no drawing, e.g. the cursor position", () => {
        const wid = "mem-cursor";

        s_whiteboard.handleEventsAndData({ t: "cursor", wid, event: "move", d: [1, 2] });

        expect(s_whiteboard.loadStoredData(wid)).toEqual([]);
    });

    test.each([
        "addTextBox",
        "removeTextbox",
        "setTextboxPosition",
        "setTextboxFontSize",
        "setTextboxFontColor",
        "setTextboxBackgroundColor",
    ])("Stores the textbox event %s", (tool) => {
        const wid = "mem-textbox-" + tool;

        s_whiteboard.handleEventsAndData({ t: tool, wid, username: "anna", d: ["tb1", "value"] });

        expect(s_whiteboard.loadStoredData(wid)).toEqual([
            { t: tool, username: "anna", d: ["tb1", "value"] },
        ]);
    });

    test("Keeps only the latest text of a textbox", () => {
        const wid = "mem-text";
        const setText = (id, text) =>
            s_whiteboard.handleEventsAndData({ t: "setTextboxText", wid, d: [id, text] });

        setText("tb1", "first");
        setText("tb2", "other");
        setText("tb1", "second");

        expect(s_whiteboard.loadStoredData(wid).map((event) => event.d)).toEqual([
            ["tb2", "other"],
            ["tb1", "second"],
        ]);
    });

    test("Undo removes the last action of that user with all its events", () => {
        const wid = "mem-undo";
        draw(wid, "anna", 1);
        draw(wid, "ben", 1);
        draw(wid, "anna", 2, { d: [3, 4] });
        draw(wid, "anna", 2, { d: [5, 6] });

        s_whiteboard.handleEventsAndData({ t: "undo", wid, username: "anna" });

        expect(s_whiteboard.loadStoredData(wid)).toEqual([
            { t: "pen", username: "anna", drawId: 1, d: [1, 2] },
            { t: "pen", username: "ben", drawId: 1, d: [1, 2] },
        ]);
    });

    test("Undo leaves the board alone when the user has drawn nothing", () => {
        const wid = "mem-undo-foreign";
        draw(wid, "ben", 1);

        s_whiteboard.handleEventsAndData({ t: "undo", wid, username: "anna" });

        expect(s_whiteboard.loadStoredData(wid)).toHaveLength(1);
    });

    test("Redo restores the action undone last", () => {
        const wid = "mem-redo";
        draw(wid, "anna", 1);
        draw(wid, "anna", 2, { d: [3, 4] });
        draw(wid, "anna", 2, { d: [5, 6] });
        s_whiteboard.handleEventsAndData({ t: "undo", wid, username: "anna" });
        s_whiteboard.handleEventsAndData({ t: "undo", wid, username: "anna" });
        expect(s_whiteboard.loadStoredData(wid)).toEqual([]);

        s_whiteboard.handleEventsAndData({ t: "redo", wid, username: "anna" });

        expect(s_whiteboard.loadStoredData(wid).map((event) => event.drawId)).toEqual([1]);
    });

    test("Redo does not restore what another user has undone", () => {
        const wid = "mem-redo-foreign";
        draw(wid, "anna", 1);
        s_whiteboard.handleEventsAndData({ t: "undo", wid, username: "anna" });

        s_whiteboard.handleEventsAndData({ t: "redo", wid, username: "ben" });

        expect(s_whiteboard.loadStoredData(wid)).toEqual([]);
    });

    test("Redo without an earlier undo changes nothing", () => {
        const wid = "mem-redo-empty";
        draw(wid, "anna", 1);

        s_whiteboard.handleEventsAndData({ t: "redo", wid, username: "anna" });

        expect(s_whiteboard.loadStoredData(wid)).toHaveLength(1);
    });

    test("Keeps at most 1000 undone events", () => {
        const wid = "mem-undo-limit";
        for (let i = 0; i < 1005; i++) {
            draw(wid, "anna", 7, { d: [i] });
        }

        s_whiteboard.handleEventsAndData({ t: "undo", wid, username: "anna" });
        s_whiteboard.handleEventsAndData({ t: "redo", wid, username: "anna" });

        expect(s_whiteboard.loadStoredData(wid)).toHaveLength(1000);
    });

    test("Clear empties the board and forgets the undone actions", () => {
        const wid = "mem-clear";
        draw(wid, "anna", 1);
        draw(wid, "anna", 2);
        s_whiteboard.handleEventsAndData({ t: "undo", wid, username: "anna" });

        s_whiteboard.handleEventsAndData({ t: "clear", wid, username: "anna" });
        s_whiteboard.handleEventsAndData({ t: "redo", wid, username: "anna" });

        expect(s_whiteboard.loadStoredData(wid)).toEqual([]);
    });

    test("Forgets boards 12 hours after they were first loaded", () => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date("2026-01-01T00:00:00Z"));
        const wid = "mem-expiry";
        draw(wid, "anna", 1);

        jest.setSystemTime(new Date("2026-01-01T11:59:00Z"));
        expect(s_whiteboard.loadStoredData(wid)).toHaveLength(1);

        jest.setSystemTime(new Date("2026-01-01T12:00:01Z"));
        expect(s_whiteboard.loadStoredData(wid)).toEqual([]);
    });

    test("saveData fills an empty board from JSON", () => {
        const wid = "mem-save";

        s_whiteboard.saveData(wid, JSON.stringify([{ t: "rect", d: [1, 2, 3, 4] }]));

        expect(s_whiteboard.loadStoredData(wid)).toEqual([{ t: "rect", d: [1, 2, 3, 4] }]);
    });

    test("saveData keeps a board that already has content", () => {
        const wid = "mem-save-existing";
        draw(wid, "anna", 1);

        s_whiteboard.saveData(wid, JSON.stringify([{ t: "rect", d: [1, 2, 3, 4] }]));

        expect(s_whiteboard.loadStoredData(wid).map((event) => event.t)).toEqual(["pen"]);
    });

    test("saveData without data leaves the board empty", () => {
        const wid = "mem-save-nothing";

        s_whiteboard.saveData(wid, undefined);

        expect(s_whiteboard.loadStoredData(wid)).toEqual([]);
    });

    test("copyStoredData copies the events to an empty board", () => {
        draw("mem-copy-source", "anna", 1);

        s_whiteboard.copyStoredData("mem-copy-source", "mem-copy-target");
        // the copy must be independent of the source board
        draw("mem-copy-source", "anna", 2);

        expect(s_whiteboard.loadStoredData("mem-copy-target")).toHaveLength(1);
        expect(s_whiteboard.loadStoredData("mem-copy-source")).toHaveLength(2);
    });

    test("copyStoredData keeps a target board that already has content", () => {
        draw("mem-copy-full-source", "anna", 1);
        draw("mem-copy-full-source", "anna", 2);
        draw("mem-copy-full-target", "ben", 7);

        s_whiteboard.copyStoredData("mem-copy-full-source", "mem-copy-full-target");

        expect(s_whiteboard.loadStoredData("mem-copy-full-target")).toEqual([
            expect.objectContaining({ username: "ben", drawId: 7 }),
        ]);
    });

    test("copyStoredData copies nothing from an empty board", () => {
        draw("mem-copy-keep", "anna", 1);

        s_whiteboard.copyStoredData("mem-copy-empty-source", "mem-copy-keep");

        expect(s_whiteboard.loadStoredData("mem-copy-keep")).toHaveLength(1);
    });
});

describe("with the file database", () => {
    const SAVE_DELAY_MS = 10 * 1000;
    let s_whiteboard;
    let workDir;
    let previousDir;

    function boardFile(wid) {
        return path.join(workDir, "savedBoards", wid + ".json");
    }

    // null while the file is missing or still being written
    function readBoardFile(wid) {
        try {
            return JSON.parse(fs.readFileSync(boardFile(wid), "utf8"));
        } catch (e) {
            return null;
        }
    }

    // fs.writeFile and fs.unlink answer asynchronously; wait for the result with real timers
    async function waitFor(condition) {
        jest.useRealTimers();
        for (let i = 0; i < 200 && !condition(); i++) {
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        expect(condition()).toBe(true);
    }

    beforeAll(() => {
        // the board folder is relative to the working directory
        previousDir = process.cwd();
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), "whiteboard-test-"));
        process.chdir(workDir);
        jest.isolateModules(() => {
            const config = require("./config/config");
            config.backend.enableFileDatabase = true;
            s_whiteboard = require("./s_whiteboard");
        });
    });

    afterAll(() => {
        process.chdir(previousDir);
        fs.rmSync(workDir, { recursive: true, force: true });
    });

    beforeEach(() => {
        jest.useFakeTimers();
    });

    test("Creates the board folder on startup", () => {
        expect(fs.statSync(path.join(workDir, "savedBoards")).isDirectory()).toBe(true);
    });

    test("Writes the board to its file 10 seconds after a change", async () => {
        const wid = "file-save";

        s_whiteboard.handleEventsAndData({ t: "rect", wid, d: [1, 2, 3, 4] });
        jest.advanceTimersByTime(SAVE_DELAY_MS - 1);
        expect(fs.existsSync(boardFile(wid))).toBe(false);
        // a second change within the delay is part of the same write
        s_whiteboard.handleEventsAndData({ t: "circle", wid, d: [5, 6, 7] });
        jest.advanceTimersByTime(1);

        await waitFor(() => readBoardFile(wid) !== null);
        expect(readBoardFile(wid)).toEqual([
            { t: "rect", d: [1, 2, 3, 4] },
            { t: "circle", d: [5, 6, 7] },
        ]);
    });

    test("Writes again for a change after the previous write", async () => {
        const wid = "file-save-again";
        s_whiteboard.handleEventsAndData({ t: "rect", wid, d: [1] });
        jest.advanceTimersByTime(SAVE_DELAY_MS);
        await waitFor(() => readBoardFile(wid) !== null);

        jest.useFakeTimers();
        s_whiteboard.handleEventsAndData({ t: "rect", wid, d: [2] });
        jest.advanceTimersByTime(SAVE_DELAY_MS);

        await waitFor(() => (readBoardFile(wid) || []).length === 2);
    });

    test("Loads a board from its file", () => {
        const wid = "file-load";
        fs.writeFileSync(boardFile(wid), JSON.stringify([{ t: "line", d: [1, 2, 3, 4] }]));

        expect(s_whiteboard.loadStoredData(wid)).toEqual([{ t: "line", d: [1, 2, 3, 4] }]);
    });

    test("Starts with an empty board when there is no file", () => {
        expect(s_whiteboard.loadStoredData("file-missing")).toEqual([]);
    });

    test("Clear deletes the board file and writes no new one", async () => {
        const wid = "file-clear";
        fs.writeFileSync(boardFile(wid), JSON.stringify([{ t: "line", d: [1, 2, 3, 4] }]));
        s_whiteboard.loadStoredData(wid);

        s_whiteboard.handleEventsAndData({ t: "clear", wid });
        jest.advanceTimersByTime(SAVE_DELAY_MS);

        await waitFor(() => !fs.existsSync(boardFile(wid)));
    });

    test("Rejects a whiteboard id that leaves the board folder", () => {
        expect(() => s_whiteboard.loadStoredData("../escape")).toThrow(
            "Attempted path traversal attack"
        );
    });

    test("Logs a failed write instead of throwing", async () => {
        const wid = "file-write-error";
        const error = new Error("disk full");
        jest.spyOn(fs, "writeFile").mockImplementation((file, data, callback) => callback(error));

        s_whiteboard.handleEventsAndData({ t: "rect", wid, d: [1] });
        jest.advanceTimersByTime(SAVE_DELAY_MS);

        expect(console.log).toHaveBeenCalledWith(error);
    });

    test("Logs a failed delete instead of throwing", () => {
        const error = new Error("locked");
        jest.spyOn(fs, "unlink").mockImplementation((file, callback) => callback(error));

        s_whiteboard.handleEventsAndData({ t: "clear", wid: "file-unlink-error" });

        expect(console.log).toHaveBeenCalledWith(error);
    });
});
