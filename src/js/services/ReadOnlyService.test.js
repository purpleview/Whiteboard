/**
 * @jest-environment jsdom
 */
import { $, installDom, cleanupDom, serverConfig } from "../../../test/dom";

let ConfigService;
let ReadOnlyService;
let clickedTools;

beforeEach(() => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    installDom();
    // main.js marks the clicked tool as the active one
    clickedTools = [];
    $(".whiteboard-tool").on("click", function () {
        clickedTools.push($(this).attr("tool"));
        $(".whiteboard-tool").removeClass("active");
        $(this).addClass("active");
    });
    // the service is a singleton that keeps its mode; start each test with a new one
    jest.isolateModules(() => {
        ConfigService = require("./ConfigService").default;
        ReadOnlyService = require("./ReadOnlyService").default;
    });
});

afterEach(() => {
    cleanupDom();
    jest.restoreAllMocks();
});

function editButtons() {
    return $(".whiteboard-edit-group > button").toArray();
}

test("Is read-only before anything else happened", () => {
    expect(ReadOnlyService.readOnlyActive).toBe(true);
    expect(ReadOnlyService.previousToolHtmlElem).toBe(null);
});

describe("activateReadOnlyMode", () => {
    beforeEach(() => {
        ConfigService.initFromServer(serverConfig());
        ReadOnlyService.deactivateReadOnlyMode();
        clickedTools.length = 0;
    });

    test("Switches to the mouse tool and disables all tools and edit buttons", () => {
        ReadOnlyService.activateReadOnlyMode();

        expect(ReadOnlyService.readOnlyActive).toBe(true);
        expect(clickedTools).toEqual(["mouse"]);
        expect(
            $(".whiteboard-tool")
                .toArray()
                .every((tool) => tool.disabled)
        ).toBe(true);
        expect(editButtons().every((button) => button.disabled)).toBe(true);
        expect($(".whiteboard-edit-group.group-disabled")).toHaveLength(
            $(".whiteboard-edit-group").length
        );
    });

    test("Shows the lock button instead of the unlock button", () => {
        ReadOnlyService.activateReadOnlyMode();

        expect($("#whiteboardLockBtn").css("display")).not.toBe("none");
        expect($("#whiteboardUnlockBtn").css("display")).toBe("none");
    });

    test("Keeps the toolbar visible by default", () => {
        ReadOnlyService.activateReadOnlyMode();

        expect($("#toolbar").css("display")).not.toBe("none");
    });

    test("Hides the toolbar on request", () => {
        ReadOnlyService.activateReadOnlyMode(true);

        expect($("#toolbar").css("display")).toBe("none");
    });

    test("Remembers the tool that was active", () => {
        $(".whiteboard-tool[tool=circle]").click();

        ReadOnlyService.activateReadOnlyMode();

        expect(ReadOnlyService.previousToolHtmlElem.attr("tool")).toBe("circle");
    });
});

describe("deactivateReadOnlyMode", () => {
    test("Stays read-only on a read-only whiteboard", () => {
        ConfigService.initFromServer(serverConfig({}, { isReadOnly: true }));
        ReadOnlyService.activateReadOnlyMode(true);

        ReadOnlyService.deactivateReadOnlyMode();

        expect(ReadOnlyService.readOnlyActive).toBe(true);
        expect($("#toolbar").css("display")).toBe("none");
        expect(
            $(".whiteboard-tool")
                .toArray()
                .every((tool) => tool.disabled)
        ).toBe(true);
    });

    test("Enables the tools and edit buttons and shows the toolbar again", () => {
        ConfigService.initFromServer(serverConfig());
        ReadOnlyService.activateReadOnlyMode(true);

        ReadOnlyService.deactivateReadOnlyMode();

        expect(ReadOnlyService.readOnlyActive).toBe(false);
        expect(
            $(".whiteboard-tool")
                .toArray()
                .some((tool) => tool.disabled)
        ).toBe(false);
        expect(editButtons().some((button) => button.disabled)).toBe(false);
        expect($(".whiteboard-edit-group.group-disabled")).toHaveLength(0);
        expect($("#toolbar").css("display")).not.toBe("none");
        expect($("#whiteboardUnlockBtn").css("display")).not.toBe("none");
        expect($("#whiteboardLockBtn").css("display")).toBe("none");
    });

    test("Selects the tool again that was active before", () => {
        ConfigService.initFromServer(serverConfig());
        ReadOnlyService.deactivateReadOnlyMode();
        $(".whiteboard-tool[tool=circle]").click();
        ReadOnlyService.activateReadOnlyMode();
        clickedTools.length = 0;

        ReadOnlyService.deactivateReadOnlyMode();

        expect(clickedTools).toEqual(["circle"]);
    });

    test("Selects no tool when read-only mode was never activated", () => {
        ConfigService.initFromServer(serverConfig());

        ReadOnlyService.deactivateReadOnlyMode();

        expect(clickedTools).toEqual([]);
        expect(ReadOnlyService.readOnlyActive).toBe(false);
    });
});
