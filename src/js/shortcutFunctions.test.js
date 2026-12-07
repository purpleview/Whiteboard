/**
 * @jest-environment jsdom
 */
jest.mock("./whiteboard", () => ({
    __esModule: true,
    default: {
        tool: "mouse",
        latestActiveTextBoxId: null,
        clearWhiteboard: jest.fn(),
        undoWhiteboardClick: jest.fn(),
        redoWhiteboardClick: jest.fn(),
        redrawMouseCursor: jest.fn(),
        setStrokeThickness: jest.fn(),
        setDrawColor: jest.fn(),
        escKeyAction: jest.fn(),
        delKeyAction: jest.fn(),
    },
}));

import { $, installDom, cleanupDom, serverConfig } from "../../test/dom";
import whiteboard from "./whiteboard";
import keybinds from "./keybinds";
import shortcutFunctions from "./shortcutFunctions";
import ConfigService from "./services/ConfigService";
import ReadOnlyService from "./services/ReadOnlyService";

// shortcuts that also work on a locked whiteboard
const READ_ONLY_SHORTCUTS = [
    "saveWhiteboardAsImage",
    "saveWhiteboardAsJson",
    "shareWhiteboard",
    "hideShowControls",
];

let clicked;

beforeAll(() => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    ConfigService.initFromServer(serverConfig());
    console.log.mockRestore();
});

beforeEach(() => {
    installDom();
    whiteboard.tool = "mouse";
    whiteboard.latestActiveTextBoxId = null;
    // the real whiteboard shows the draw color in the color picker button
    whiteboard.setDrawColor.mockImplementation((color) =>
        $("#whiteboardColorpicker").css({ background: color })
    );
    // main.js marks the clicked tool as the active one
    $(".whiteboard-tool").on("click", function () {
        $(".whiteboard-tool").removeClass("active");
        $(this).addClass("active");
    });
    clicked = [];
    trackClicks($("button, #whiteboardColorpicker"));
    ReadOnlyService.deactivateReadOnlyMode();
    clicked.length = 0;
});

afterEach(() => {
    cleanupDom();
    jest.clearAllMocks();
    jest.restoreAllMocks();
});

// Handlers bound to the elements themselves, like the ones of main.js: jQuery runs them for
// click() even while a button is disabled.
function trackClicks(elements) {
    elements.on("click", function () {
        clicked.push($(this).attr("id") || $(this).attr("class"));
    });
}

function activeTool() {
    return $(".whiteboard-tool.active").attr("tool");
}

describe("keybinds", () => {
    test.each(Object.entries(keybinds))("%s is bound to an existing shortcut (%s)", (key, name) => {
        expect(typeof shortcutFunctions[name]).toBe("function");
    });
});

describe("on a locked whiteboard", () => {
    beforeEach(() => {
        $("body").append('<div class="dragMe"><button class="addToCanvasBtn"></button></div>');
        trackClicks($(".dragMe button"));
        ReadOnlyService.activateReadOnlyMode();
        clicked.length = 0;
    });

    const editingShortcuts = Object.keys(shortcutFunctions).filter(
        (name) => !READ_ONLY_SHORTCUTS.includes(name)
    );

    test.each(editingShortcuts)("%s does nothing", (name) => {
        shortcutFunctions[name]();

        expect(clicked).toEqual([]);
        Object.values(whiteboard)
            .filter((member) => jest.isMockFunction(member))
            .forEach((method) => expect(method).not.toHaveBeenCalled());
        expect(activeTool()).toBe("mouse");
    });

    test("saveWhiteboardAsImage still creates a snapshot", () => {
        shortcutFunctions.saveWhiteboardAsImage();

        expect(clicked).toEqual(["saveAsImageBtn"]);
    });

    test("hideShowControls still toggles the button bar", () => {
        shortcutFunctions.hideShowControls();

        expect(clicked).toEqual(["minMaxBtn"]);
    });
});

describe("whiteboard actions", () => {
    test.each([
        ["clearWhiteboard", "clearWhiteboard"],
        ["undoStep", "undoWhiteboardClick"],
        ["redoStep", "redoWhiteboardClick"],
        ["cancelAllActions", "escKeyAction"],
        ["deleteSelection", "delKeyAction"],
    ])("%s calls whiteboard.%s", (shortcut, method) => {
        shortcutFunctions[shortcut]();

        expect(whiteboard[method]).toHaveBeenCalledTimes(1);
    });
});

describe("tools", () => {
    test.each(["mouse", "recSelect", "pen", "line", "rect", "circle", "text", "eraser"])(
        "setTool_%s selects the tool",
        (tool) => {
            shortcutFunctions["setTool_" + tool]();

            expect(activeTool()).toBe(tool);
        }
    );

    test.each(["pen", "eraser"])("setTool_%s redraws the own cursor", (tool) => {
        shortcutFunctions["setTool_" + tool]();

        expect(whiteboard.redrawMouseCursor).toHaveBeenCalledTimes(1);
    });

    test("toggleLineRecCircle cycles through line, rectangle and circle", () => {
        const tools = [];
        for (let i = 0; i < 4; i++) {
            shortcutFunctions.toggleLineRecCircle();
            tools.push(activeTool());
        }

        expect(tools).toEqual(["line", "rect", "circle", "line"]);
    });

    test("togglePenEraser switches between pen and eraser", () => {
        shortcutFunctions.setTool_mouse();
        const tools = [];
        for (let i = 0; i < 3; i++) {
            shortcutFunctions.togglePenEraser();
            tools.push(activeTool());
        }

        expect(tools).toEqual(["pen", "eraser", "pen"]);
    });
});

describe("thickness", () => {
    test("thickness_bigger raises the slider by one and applies the thickness", () => {
        $("#whiteboardThicknessSlider").val(10);

        shortcutFunctions.thickness_bigger();

        expect($("#whiteboardThicknessSlider").val()).toBe("11");
        expect(whiteboard.setStrokeThickness).toHaveBeenCalledWith(11);
        expect(whiteboard.redrawMouseCursor).toHaveBeenCalledTimes(1);
    });

    test("thickness_smaller lowers the slider by one and applies the thickness", () => {
        $("#whiteboardThicknessSlider").val(10);

        shortcutFunctions.thickness_smaller();

        expect($("#whiteboardThicknessSlider").val()).toBe("9");
        expect(whiteboard.setStrokeThickness).toHaveBeenCalledWith(9);
        expect(whiteboard.redrawMouseCursor).toHaveBeenCalledTimes(1);
    });
});

describe("colors", () => {
    test("openColorPicker opens the color picker", () => {
        shortcutFunctions.openColorPicker();

        expect(clicked).toEqual(["whiteboardColorpicker"]);
    });

    test.each([
        ["setDrawColorBlack", "black"],
        ["setDrawColorRed", "red"],
        ["setDrawColorGreen", "green"],
        ["setDrawColorBlue", "blue"],
        ["setDrawColorYellow", "yellow"],
    ])("%s draws in %s and redraws the own cursor", (shortcut, color) => {
        shortcutFunctions[shortcut]();

        expect(whiteboard.setDrawColor).toHaveBeenCalledWith(color);
        expect(whiteboard.redrawMouseCursor).toHaveBeenCalledTimes(1);
    });

    test("toggleMainColors cycles through blue, green, yellow, red and black", () => {
        for (let i = 0; i < 6; i++) {
            shortcutFunctions.toggleMainColors();
        }

        expect(whiteboard.setDrawColor.mock.calls.map(([color]) => color)).toEqual([
            "blue",
            "green",
            "yellow",
            "red",
            "black",
            "blue",
        ]);
    });
});

describe("buttons", () => {
    test("saveWhiteboardAsImage creates a snapshot", () => {
        shortcutFunctions.saveWhiteboardAsImage();

        expect(clicked).toEqual(["saveAsImageBtn"]);
    });

    test("hideShowControls toggles the button bar", () => {
        shortcutFunctions.hideShowControls();

        expect(clicked).toEqual(["minMaxBtn"]);
    });
});

describe("element that is being placed", () => {
    beforeEach(() => {
        $("body").append(
            '<div class="dragMe" id="first" style="position:absolute">' +
                '<button class="addToCanvasBtn"></button>' +
                '<button class="addToBackgroundBtn"></button></div>' +
                '<div class="dragMe" id="second" style="position:absolute">' +
                '<button class="addToCanvasBtn"></button></div>' +
                '<div id="tx1" style="position:absolute"></div>'
        );
        trackClicks($(".dragMe button"));
        // jsdom has no layout: every element is at this position
        jest.spyOn($.fn, "position").mockImplementation(function () {
            return this.length ? { top: 100, left: 200 } : undefined;
        });
    });

    test.each([
        ["moveDraggableUp", "95px", "200px"],
        ["moveDraggableDown", "105px", "200px"],
        ["moveDraggableLeft", "100px", "195px"],
        ["moveDraggableRight", "100px", "205px"],
    ])("%s moves the first element by 5 px", (shortcut, top, left) => {
        shortcutFunctions[shortcut]();

        expect($("#first")[0].style.top).toBe(top);
        expect($("#first")[0].style.left).toBe(left);
        expect($("#second")[0].style.top).toBe("");
    });

    test.each([
        ["moveDraggableUp", "95px", "200px"],
        ["moveDraggableDown", "105px", "200px"],
        ["moveDraggableLeft", "100px", "195px"],
        ["moveDraggableRight", "100px", "205px"],
    ])("%s moves the active textbox with the text tool", (shortcut, top, left) => {
        whiteboard.tool = "text";
        whiteboard.latestActiveTextBoxId = "tx1";

        shortcutFunctions[shortcut]();

        expect($("#tx1")[0].style.top).toBe(top);
        expect($("#tx1")[0].style.left).toBe(left);
        expect($("#first")[0].style.top).toBe("");
    });

    test.each(["moveDraggableUp", "moveDraggableDown", "moveDraggableLeft", "moveDraggableRight"])(
        "%s does nothing without an element",
        (shortcut) => {
            $(".dragMe").remove();

            expect(() => shortcutFunctions[shortcut]()).not.toThrow();
        }
    );

    test("dropDraggable draws the first element to the canvas", () => {
        shortcutFunctions.dropDraggable();

        expect(clicked).toEqual(["addToCanvasBtn"]);
    });

    test("addToBackground adds the first element to the background", () => {
        shortcutFunctions.addToBackground();

        expect(clicked).toEqual(["addToBackgroundBtn"]);
    });
});
