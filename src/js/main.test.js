/**
 * @jest-environment jsdom
 */
import { $, installDom, cleanupDom, serverConfig, setElementRect } from "../../test/dom";

// State shared with the module mocks. main.js reads the address of the page while it is
// loaded, so every test loads a fresh copy of it (see loadPage).
let mockSocket;
let mockWhiteboard;
let mockPickers;
const mockIo = jest.fn();
const mockKeymage = jest.fn();
const mockGetDocument = jest.fn();
const mockI2svg = jest.fn();

jest.mock("socket.io-client", () => ({ io: (...args) => mockIo(...args) }));
jest.mock("keymage", () => ({ __esModule: true, default: (...args) => mockKeymage(...args) }));
jest.mock("vanilla-picker", () => ({
    __esModule: true,
    default: class {
        constructor(options) {
            this.options = options;
            this.destroy = jest.fn();
            mockPickers.push(this);
        }
    },
}));
jest.mock("pdfjs-dist", () => ({ getDocument: (...args) => mockGetDocument(...args) }));
jest.mock("uuid", () => ({ v4: () => "0b9f4f6e-1111-4222-8333-444455556666" }));
jest.mock("@fortawesome/fontawesome-svg-core", () => ({
    dom: { i2svg: (...args) => mockI2svg(...args) },
}));
jest.mock("./whiteboard", () => ({ __esModule: true, default: mockWhiteboard }));

const NOW = Date.UTC(2026, 0, 1, 12);
const NODE_ENV = process.env.NODE_ENV;
const OriginalFileReader = window.FileReader;
const IMAGE_DATA = "data:image/png;base64,AAAA";

let requests;
let readers;

/** Stand-in for the websocket: remembers the handlers and lets a test deliver events. */
function createSocket() {
    const handlers = {};
    const socket = {
        on: jest.fn((name, handler) => {
            handlers[name] = handlers[name] || [];
            handlers[name].push(handler);
        }),
        emit: jest.fn(),
        receive: (name, ...args) => (handlers[name] || []).forEach((handler) => handler(...args)),
        emitted: (name) =>
            socket.emit.mock.calls.filter(([event]) => event === name).map(([, data]) => data),
    };
    return socket;
}

/** Stand-in for the whiteboard: main.js only wires the page to it. */
function createWhiteboard() {
    const whiteboard = {
        tool: "mouse",
        drawFlag: false,
        prevPos: { x: 40, y: 50 },
        pressedKeys: {},
        ownCursor: { hide: jest.fn(), show: jest.fn() },
        dropIndicator: { hide: jest.fn(), show: jest.fn() },
    };
    [
        "loadWhiteboard",
        "loadData",
        "loadJsonData",
        "handleEventsAndData",
        "refreshUserBadges",
        "updateSmallestScreenResolution",
        "clearWhiteboard",
        "undoWhiteboardClick",
        "redoWhiteboardClick",
        "setStrokeThickness",
        "setDrawColor",
        "setTextBackgroundColor",
        "getImageDataBase64",
        "addImgToCanvasByUrl",
        "refreshCursorAppearance",
        "redrawMouseCursor",
        "mousedown",
        "mouseup",
    ].forEach((name) => (whiteboard[name] = jest.fn()));
    whiteboard.setTool = jest.fn((tool) => (whiteboard.tool = tool));
    return whiteboard;
}

/**
 * Open the page at the given address and load main.js, without starting it.
 * @param {string} url path and query of the page
 */
function loadPage(url = "/?whiteboardid=board1&username=Anna") {
    window.history.replaceState(null, "", url);
    installDom();
    // as in index.html: the page stays invisible until the whiteboard is set up
    document.body.style.display = "none";
    mockSocket = createSocket();
    mockIo.mockReturnValue(mockSocket);
    mockWhiteboard = createWhiteboard();
    mockPickers = [];

    const page = {};
    jest.isolateModules(() => {
        page.main = require("./main").default;
        page.ReadOnlyService = require("./services/ReadOnlyService").default;
        page.InfoService = require("./services/InfoService").default;
        page.ConfigService = require("./services/ConfigService").default;
    });
    return page;
}

/**
 * Start main.js: connect, receive the config of the server and set up the page.
 * @param {object} page result of loadPage()
 * @param {object} common overrides of the frontend config of the server
 * @param {object} whiteboardSpecific overrides of the settings of this whiteboard
 */
function start(page, common, whiteboardSpecific) {
    page.main();
    mockSocket.receive("connect");
    mockSocket.receive("whiteboardConfig", serverConfig(common, whiteboardSpecific));
    // jQuery runs the ready handler asynchronously
    jest.advanceTimersByTime(0);
    return page;
}

const open = (url, common, whiteboardSpecific) => start(loadPage(url), common, whiteboardSpecific);

const isShown = (selector) => $(selector)[0].style.display !== "none";

const alertTexts = () =>
    $(".basicalert .htmlcontent")
        .toArray()
        .map((element) => $(element).text());

/** A message as the embedding application posts it to the whiteboard. */
function tellFromModule(data) {
    window.dispatchEvent(
        new MessageEvent("message", {
            data: JSON.stringify({ sender: "whiteboardModule", ...data }),
        })
    );
}

/** Let the last file reader finish with the given result. */
function finishReading(result) {
    const reader = readers[readers.length - 1];
    reader.result = result;
    if (reader.onloadend) reader.onloadend.call(reader);
    if (reader.onload) reader.onload({ target: reader });
}

/** Open the "insert image" dialog and choose a file with the given name. */
function chooseFile(name) {
    $("#addImgToCanvasBtn").click();
    const input = document.getElementById("manualFileUpload");
    const file = new File(["content"], name);
    Object.defineProperty(input, "files", { value: [file] });
    input.dispatchEvent(new Event("change"));
    return file;
}

/** Trigger a drag&drop event on the whiteboard. */
function dragEvent(type, files) {
    const originalEvent = {
        dataTransfer: { files },
        preventDefault: jest.fn(),
        stopPropagation: jest.fn(),
    };
    $("#whiteboardContainer").trigger($.Event(type, { originalEvent }));
    return originalEvent;
}

/** A document as pdf.js returns it; every page renders into the canvas it is given. */
function createPdf(numPages, renderPromise = Promise.resolve()) {
    const pdfPage = {
        getViewport: jest.fn(() => ({ width: 300, height: 400 })),
        render: jest.fn(() => ({ promise: renderPromise })),
    };
    return { numPages, pdfPage, getPage: jest.fn(() => Promise.resolve(pdfPage)) };
}

async function flushPromises() {
    for (let i = 0; i < 10; i++) await Promise.resolve();
}

beforeAll(async () => {
    // jQuery reports the document as ready with a timer, which has to be a real one
    await new Promise((resolve) => $(resolve));
});

beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    jest.setSystemTime(NOW);
    jest.spyOn(console, "log").mockImplementation(() => {});

    requests = [];
    jest.spyOn($, "get").mockImplementation((url, data) => {
        const request = { url, data };
        request.done = (callback) => {
            request.respond = callback;
            return request;
        };
        requests.push(request);
        return request;
    });
    jest.spyOn($, "ajax").mockImplementation(() => {});
    // the page is its own parent here, so it would receive what it posts
    jest.spyOn(window, "postMessage").mockImplementation(() => {});

    readers = [];
    window.FileReader = class {
        constructor() {
            readers.push(this);
        }
        readAsDataURL(file) {
            this.read = ["dataURL", file];
        }
        readAsArrayBuffer(file) {
            this.read = ["arrayBuffer", file];
        }
        readAsText(file) {
            this.read = ["text", file];
        }
    };
});

afterEach(() => {
    cleanupDom();
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
    jest.clearAllMocks();
    window.FileReader = OriginalFileReader;
    document.title = "";
    process.env.NODE_ENV = NODE_ENV;
});

describe("address of the page", () => {
    test("Joins the whiteboard named in the address", () => {
        open("/?whiteboardid=board1&username=Anna");

        expect(mockIo).toHaveBeenCalledWith("", { path: "/ws-api" });
        expect(mockSocket.emitted("joinWhiteboard")).toEqual([
            { wid: "board1", at: "", windowWidthHeight: { w: 1000, h: 800 } },
        ]);
    });

    test("Does not join before the connection is established", () => {
        const page = loadPage();
        page.main();

        expect(mockSocket.emit).not.toHaveBeenCalled();
        expect(mockWhiteboard.loadWhiteboard).not.toHaveBeenCalled();
    });

    test("Sends the access token of the address to the server", () => {
        open("/?whiteboardid=board1&accesstoken=secret");

        expect(mockSocket.emitted("joinWhiteboard")[0].at).toBe("secret");
        expect(requests[0].data).toEqual({ wid: "board1", at: "secret" });
    });

    test("Connects below the sub directory of a reverse proxy", () => {
        open("/wb/?whiteboardid=board1");

        expect(mockIo).toHaveBeenCalledWith("", { path: "/wb/ws-api" });
        expect(requests[0].url).toBe("/wb/api/loadwhiteboard");
    });

    describe("with an address that is rewritten", () => {
        // jsdom cannot navigate and reports the attempt as an error
        beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => {}));

        test("Uses a default whiteboard without an id", () => {
            open("/");

            expect(mockSocket.emitted("joinWhiteboard")[0].wid).toBe("myNewWhiteboard");
        });

        test("Removes everything but letters, digits and dashes from the id", () => {
            open("/?whiteboardid=my%20board-2%C3%A4%21");

            expect(mockSocket.emitted("joinWhiteboard")[0].wid).toBe("myboard-2");
        });

        test("Creates a random id on request", () => {
            open("/?randomid=true");

            expect(mockSocket.emitted("joinWhiteboard")[0].wid).toBe(
                "0b9f4f6e-1111-4222-8333-444455556666"
            );
        });
    });

    test("Shows the title given in the address", () => {
        loadPage("/?whiteboardid=board1&title=Beratung%2520Musterstadt");

        expect(document.title).toBe("Beratung Musterstadt");
    });

    test("Labels the buttons in German by default", () => {
        loadPage("/?whiteboardid=board1");

        expect($("#whiteboardTrashBtn").attr("title")).toBe("Whiteboard leeren");
        expect($("#saveAsImageBtn").attr("title")).toBe("Snapshot erstellen");
    });

    test("Keeps the English labels of the page for another language", () => {
        loadPage("/?whiteboardid=board1&lang=en");

        expect($("#whiteboardTrashBtn").attr("title")).toBe("Clear whiteboard");
        expect($("#saveAsImageBtn").attr("title")).toBe("Create a snapshot");
    });
});

describe("loading the whiteboard", () => {
    test("Loads the whiteboard with the name of the user", () => {
        open("/?whiteboardid=board1&username=J%C3%B6rg");

        expect(mockWhiteboard.loadWhiteboard).toHaveBeenCalledTimes(1);
        const [container, settings] = mockWhiteboard.loadWhiteboard.mock.calls[0];
        expect(container).toBe("#whiteboardContainer");
        expect(settings).toMatchObject({
            whiteboardId: "board1",
            backgroundGridUrl: "./images/bg_grid.png",
        });
        expect(decodeURIComponent(atob(settings.username))).toBe("Jörg");
    });

    test("Invents a user name if the address has none", () => {
        jest.spyOn(Math, "random").mockReturnValue(0.123456);
        open("/?whiteboardid=board1");

        const [, settings] = mockWhiteboard.loadWhiteboard.mock.calls[0];
        expect(decodeURIComponent(atob(settings.username))).toBe("Benutzer 1234");
    });

    test("Draws what the server has stored for the whiteboard", () => {
        open();
        const stored = [{ t: "line", d: [1, 2, 3, 4] }];

        expect(requests).toHaveLength(1);
        expect(requests[0]).toMatchObject({
            url: "/api/loadwhiteboard",
            data: { wid: "board1", at: "" },
        });
        requests[0].respond(stored);

        expect(mockWhiteboard.loadData).toHaveBeenCalledWith(stored);
        expect(requests).toHaveLength(1);
    });

    test("Copies another whiteboard into an empty one", () => {
        open("/?whiteboardid=board1&copyfromwid=template");
        const template = [{ t: "rect", d: [1, 2, 3, 4] }];

        requests[0].respond([]);
        expect(requests[1]).toMatchObject({
            url: "/api/loadwhiteboard",
            data: { wid: "template", at: "" },
        });
        requests[1].respond(template);

        expect(mockWhiteboard.loadData).toHaveBeenLastCalledWith(template);
    });

    test("Does not copy another whiteboard into one that has content", () => {
        open("/?whiteboardid=board1&copyfromwid=template");

        requests[0].respond([{ t: "line", d: [1, 2, 3, 4] }]);

        expect(requests).toHaveLength(1);
    });

    test("Shows the page and unlocks the whiteboard in development", () => {
        const page = open();

        expect(document.body.style.display).not.toBe("none");
        expect(page.ReadOnlyService.readOnlyActive).toBe(false);
        expect(isShown("#toolbar")).toBe(true);
        expect(page.InfoService.infoAreDisplayed).toBe(true);
        expect(mockWhiteboard.refreshCursorAppearance).toHaveBeenCalled();
    });

    test("Hides the buttons for the toolbar of the customer at first", () => {
        open();

        expect(isShown("#showToolbarBtn")).toBe(false);
        expect(isShown("#hideToolbarBtn")).toBe(false);
    });

    test("Keeps a read-only whiteboard locked", () => {
        const page = open(undefined, {}, { isReadOnly: true });

        expect(page.ReadOnlyService.readOnlyActive).toBe(true);
        expect($("#whiteboardPenBtn").prop("disabled")).toBe(true);
    });

    test("Restores the stroke thickness saved for the tool", () => {
        window.localStorage.setItem("item_thickness_pen", "7");
        open();

        expect(mockWhiteboard.setStrokeThickness).toHaveBeenCalledWith("7");
        expect($("#whiteboardThicknessSlider").val()).toBe("7");
    });

    test("Registers every keyboard shortcut", () => {
        const keybinds = require("./keybinds").default;
        open();

        expect(mockKeymage).toHaveBeenCalledTimes(Object.keys(keybinds).length);
        mockKeymage.mock.calls.forEach(([key, action, options]) => {
            expect(Object.keys(keybinds)).toContain(key);
            expect(action).toEqual(expect.any(Function));
            expect(options).toEqual({ preventDefault: true });
        });
    });

    test("Reports a shortcut without a function and registers the others", () => {
        jest.spyOn(console, "error").mockImplementation(() => {});
        jest.doMock("./keybinds", () => ({
            __esModule: true,
            default: { "ctrl + q": "doesNotExist", "ctrl + z": "undoStep" },
        }));
        try {
            open();
        } finally {
            jest.dontMock("./keybinds");
        }

        expect(mockKeymage).toHaveBeenCalledTimes(1);
        expect(mockKeymage.mock.calls[0][0]).toBe("ctrl + z");
        expect(console.error.mock.calls[0]).toEqual(
            expect.arrayContaining(["ctrl + q", "doesNotExist"])
        );
    });

    describe("in production", () => {
        beforeEach(() => (process.env.NODE_ENV = "production"));

        test("Stays locked without toolbar and tells the embedding page it is ready", () => {
            const page = open();

            expect(page.ReadOnlyService.readOnlyActive).toBe(true);
            expect(isShown("#toolbar")).toBe(false);
            expect(window.postMessage).toHaveBeenCalledWith("whiteboardService ready", "*");
            expect(page.InfoService.infoAreDisplayed).toBe(false);
        });

        test("Follows the server config for read-only mode and info display", () => {
            const page = open(undefined, {
                onWhiteboardLoad: { setReadOnly: true, displayInfo: true },
            });

            expect(page.ReadOnlyService.readOnlyActive).toBe(true);
            expect(window.postMessage).not.toHaveBeenCalled();
            expect(page.InfoService.infoAreDisplayed).toBe(true);
        });

        test("Unlocks the whiteboard for an agent", () => {
            const page = open();

            tellFromModule({ isAgent: true, isAgentInConversation: false });

            expect(page.ReadOnlyService.readOnlyActive).toBe(false);
            expect(isShown("#toolbar")).toBe(true);
            expect(isShown("#showToolbarBtn")).toBe(false);
        });

        test("Offers the agent to show the toolbar to the customer if the agent decides", () => {
            open();

            tellFromModule({
                isAgent: true,
                isAgentInConversation: true,
                customerUse: "Set by agent",
            });

            expect(isShown("#showToolbarBtn")).toBe(true);
        });

        test("Keeps the whiteboard locked for a customer", () => {
            const page = open();

            tellFromModule({
                isAgent: false,
                isAgentInConversation: true,
                customerUse: "Set by agent",
            });

            expect(page.ReadOnlyService.readOnlyActive).toBe(true);
            expect(isShown("#showToolbarBtn")).toBe(false);
        });

        test.each([
            ["text that is not JSON", "whiteboardService ready"],
            ["a message of another sender", JSON.stringify({ sender: "other", isAgent: true })],
        ])("Ignores %s", (description, data) => {
            const page = open();

            window.dispatchEvent(new MessageEvent("message", { data }));

            expect(page.ReadOnlyService.readOnlyActive).toBe(true);
        });
    });
});

describe("events of the server", () => {
    test("Draws what other participants send and counts the messages", () => {
        const page = open();
        const content = { t: "line", d: [1, 2, 3, 4] };

        mockSocket.receive("drawToWhiteboard", content);

        expect(mockWhiteboard.handleEventsAndData).toHaveBeenCalledWith(content, true);
        expect(page.InfoService.nbMessagesReceived).toBe(1);
    });

    test("Takes over the info of the server and updates the smallest screen", () => {
        const page = open();

        mockSocket.receive("whiteboardInfoUpdate", {
            nbConnectedUsers: 3,
            smallestScreenResolution: { w: 800, h: 600 },
        });

        expect(page.InfoService.nbConnectedUsers).toBe(3);
        expect(page.InfoService.smallestScreenResolution).toEqual({ w: 800, h: 600 });
        expect(mockWhiteboard.updateSmallestScreenResolution).toHaveBeenCalledWith("de");
    });

    test("Refreshes the user badges on request", () => {
        open();

        mockSocket.receive("refreshUserBadges");

        expect(mockWhiteboard.refreshUserBadges).toHaveBeenCalledTimes(1);
    });

    test("Hides and shows the toolbar when the agent toggles it", () => {
        const page = open();

        mockSocket.receive("toggleToolbar", false);
        expect(page.ReadOnlyService.readOnlyActive).toBe(true);
        expect(isShown("#toolbar")).toBe(false);

        mockSocket.receive("toggleToolbar", true);
        expect(page.ReadOnlyService.readOnlyActive).toBe(false);
        expect(isShown("#toolbar")).toBe(true);
    });

    test("Reports a wrong access token once", () => {
        open();

        mockSocket.receive("wrongAccessToken");
        mockSocket.receive("wrongAccessToken");

        expect(alertTexts()).toEqual(["Access denied! Wrong accessToken!"]);
    });

    test("Shows the toolbar to a joining customer if its use is unrestricted", () => {
        open("/?whiteboardid=board1&accesstoken=secret");
        tellFromModule({ isAgent: true, isAgentInConversation: true, customerUse: "Unrestricted" });

        mockSocket.receive("userJoined");

        expect(mockSocket.emitted("toggleToolbar")).toEqual([{ at: "secret", value: true }]);
    });

    test.each([
        ["outside a conversation", { isAgentInConversation: false, customerUse: "Unrestricted" }],
        ["if the agent decides", { isAgentInConversation: true, customerUse: "Set by agent" }],
    ])("Does not show the toolbar to a joining customer %s", (description, state) => {
        open();
        tellFromModule({ isAgent: true, ...state });

        mockSocket.receive("userJoined");

        expect(mockSocket.emitted("toggleToolbar")).toEqual([]);
    });
});

describe("sending to the server", () => {
    const sendFunction = () => mockWhiteboard.loadWhiteboard.mock.calls[0][1].sendFunction;

    test("Sends drawings with the access token and counts them", () => {
        const page = open("/?whiteboardid=board1&accesstoken=secret");

        sendFunction()({ t: "pen", d: [1, 2, 3, 4] });

        expect(mockSocket.emitted("drawToWhiteboard")).toEqual([
            { t: "pen", d: [1, 2, 3, 4], at: "secret" },
        ]);
        expect(page.InfoService.nbMessagesSent).toBe(1);
    });

    test("Sends nothing while the whiteboard is locked", () => {
        const page = open();
        page.ReadOnlyService.activateReadOnlyMode();

        sendFunction()({ t: "pen", d: [1, 2, 3, 4] });

        expect(mockSocket.emitted("drawToWhiteboard")).toEqual([]);
        expect(page.InfoService.nbMessagesSent).toBe(0);
    });

    test("Reports a new window size", () => {
        open();

        $(window).trigger("resize");

        expect(mockSocket.emitted("updateScreenResolution")).toEqual([
            { at: "", windowWidthHeight: { w: 1000, h: 800 } },
        ]);
    });

    test("Tells the server to show or hide the toolbar of the customer", () => {
        open();

        $("#showToolbarBtn").click();
        expect(isShown("#showToolbarBtn")).toBe(false);
        expect(isShown("#hideToolbarBtn")).toBe(true);

        $("#hideToolbarBtn").click();
        expect(isShown("#showToolbarBtn")).toBe(true);
        expect(isShown("#hideToolbarBtn")).toBe(false);

        expect(mockSocket.emitted("toggleToolbar")).toEqual([
            { at: "", value: true },
            { at: "", value: false },
        ]);
    });
});

describe("toolbar", () => {
    test("Asks for confirmation before clearing the whiteboard", () => {
        open();

        $("#whiteboardTrashBtn").click();
        expect(isShown("#whiteboardTrashBtn")).toBe(false);
        expect(isShown("#whiteboardTrashBtnConfirm")).toBe(true);
        expect(mockWhiteboard.clearWhiteboard).not.toHaveBeenCalled();

        $("#whiteboardTrashBtnConfirm").click();
        expect(mockWhiteboard.clearWhiteboard).toHaveBeenCalledTimes(1);
        expect(isShown("#whiteboardTrashBtn")).toBe(true);
        expect(isShown("#whiteboardTrashBtnConfirm")).toBe(false);
    });

    test("Withdraws the confirmation when the pointer leaves the button", () => {
        open();
        $("#whiteboardTrashBtn").click();

        $("#whiteboardTrashBtnConfirm").trigger("mouseout");

        expect(isShown("#whiteboardTrashBtn")).toBe(true);
        expect(isShown("#whiteboardTrashBtnConfirm")).toBe(false);
        expect(mockWhiteboard.clearWhiteboard).not.toHaveBeenCalled();
    });

    test("Undoes and redoes", () => {
        open();

        $("#whiteboardUndoBtn").click();
        $("#whiteboardRedoBtn").click();

        expect(mockWhiteboard.undoWhiteboardClick).toHaveBeenCalledTimes(1);
        expect(mockWhiteboard.redoWhiteboardClick).toHaveBeenCalledTimes(1);
    });

    test("Locks and unlocks the whiteboard", () => {
        const page = open();

        $("#whiteboardUnlockBtn").click();
        expect(page.ReadOnlyService.readOnlyActive).toBe(true);
        // the user locked it on their own, so the toolbar stays
        expect(isShown("#toolbar")).toBe(true);

        $("#whiteboardLockBtn").click();
        expect(page.ReadOnlyService.readOnlyActive).toBe(false);
    });

    test("Switches the tool and shows its icon next to the thickness slider", () => {
        open();

        $("#whiteboardRectangleBtn").click();

        expect(mockWhiteboard.setTool).toHaveBeenLastCalledWith("rect");
        expect($(".whiteboard-tool.active").attr("id")).toBe("whiteboardRectangleBtn");
        expect($(".activeToolIcon").html()).toBe($("#whiteboardRectangleBtn").html());
    });

    test.each(["whiteboardMouseBtn", "whiteboardSelectBtn"])(
        "Shows no tool icon for %s",
        (buttonId) => {
            open();

            $("#" + buttonId).click();

            expect($(".activeToolIcon").html()).toBe("");
        }
    );

    test("Offers the background color only for text and sticky notes", () => {
        open();
        expect(isShown("#textboxBackgroundColorPickerBtn")).toBe(false);

        $("#whiteboardTextBtn").click();
        expect(isShown("#textboxBackgroundColorPickerBtn")).toBe(true);

        $("#whiteboardPenBtn").click();
        expect(isShown("#textboxBackgroundColorPickerBtn")).toBe(false);

        $("#whiteboardStickyBtn").click();
        expect(isShown("#textboxBackgroundColorPickerBtn")).toBe(true);
    });

    test("Remembers the stroke thickness for each tool", () => {
        open();

        $("#whiteboardEraserBtn").click();
        $("#whiteboardThicknessSlider").val("12").trigger("input");
        expect(mockWhiteboard.setStrokeThickness).toHaveBeenLastCalledWith("12");
        expect(window.localStorage.getItem("item_thickness_eraser")).toBe("12");

        $("#whiteboardLineBtn").click();
        $("#whiteboardThicknessSlider").val("4").trigger("input");

        $("#whiteboardEraserBtn").click();
        expect(mockWhiteboard.setStrokeThickness).toHaveBeenLastCalledWith("12");
        expect($("#whiteboardThicknessSlider").val()).toBe("12");
    });

    test("Ignores the thickness slider while the whiteboard is locked", () => {
        const page = open();
        page.ReadOnlyService.activateReadOnlyMode();
        mockWhiteboard.setStrokeThickness.mockClear();

        $("#whiteboardThicknessSlider").val("12").trigger("input");

        expect(mockWhiteboard.setStrokeThickness).not.toHaveBeenCalled();
    });

    test("Collapses and expands the toolbar", () => {
        open();
        const otherGroups = $("#toolbar .btn-group:not(.minGroup)").toArray();

        $("#minMaxBtn").click();
        expect(otherGroups.every((group) => group.style.display === "none")).toBe(true);
        expect(isShown(".minGroup")).toBe(true);
        expect(isShown("#minBtn")).toBe(false);
        expect(isShown("#maxBtn")).toBe(true);

        $("#minMaxBtn").click();
        expect(otherGroups.every((group) => group.style.display !== "none")).toBe(true);
        expect(isShown("#minBtn")).toBe(true);
        expect(isShown("#maxBtn")).toBe(false);
    });
});

describe("shift key", () => {
    const press = (which) => $(document).trigger($.Event("keydown", { which }));
    const release = (which) => $(document).trigger($.Event("keyup", { which }));

    test("Draws straight lines with the pen while shift is held", () => {
        open();
        $("#whiteboardPenBtn").click();

        press(16);
        expect(mockWhiteboard.tool).toBe("line");
        expect(mockWhiteboard.pressedKeys.shift).toBe(true);
        expect(mockWhiteboard.ownCursor.hide).toHaveBeenCalled();

        release(16);
        expect(mockWhiteboard.tool).toBe("pen");
        expect(mockWhiteboard.pressedKeys.shift).toBe(false);
        expect(mockWhiteboard.ownCursor.show).toHaveBeenCalled();
    });

    test("Continues a stroke in progress as a line from the same point", () => {
        open();
        $("#whiteboardPenBtn").click();
        mockWhiteboard.drawFlag = true;
        const toolAtCall = [];
        mockWhiteboard.mouseup.mockImplementation(() => toolAtCall.push(mockWhiteboard.tool));
        mockWhiteboard.mousedown.mockImplementation(() => toolAtCall.push(mockWhiteboard.tool));

        press(16);

        expect(mockWhiteboard.mouseup).toHaveBeenCalledWith({ offsetX: 40, offsetY: 50 });
        expect(mockWhiteboard.mousedown).toHaveBeenCalledWith({ offsetX: 40, offsetY: 50 });
        expect(toolAtCall).toEqual(["pen", "line"]);
    });

    test("Keeps other tools and only notes the key", () => {
        open();
        $("#whiteboardRectangleBtn").click();

        press(16);
        expect(mockWhiteboard.tool).toBe("rect");
        expect(mockWhiteboard.pressedKeys.shift).toBe(true);

        release(16);
        expect(mockWhiteboard.tool).toBe("rect");
        expect(mockWhiteboard.pressedKeys.shift).toBe(false);
    });

    test("Keeps the pen while ctrl is held as well", () => {
        open();
        $("#whiteboardPenBtn").click();

        press(17);
        press(16);
        expect(mockWhiteboard.tool).toBe("pen");

        release(16);
        release(17);
        press(16);
        expect(mockWhiteboard.tool).toBe("line");
    });
});

describe("snapshot", () => {
    test("Downloads the image through a new window", () => {
        open(undefined, { imageDownloadFormat: "jpeg", drawBackgroundGrid: true });
        const body = { appendChild: jest.fn(), removeChild: jest.fn() };
        const newWindow = { document: { body }, close: jest.fn() };
        jest.spyOn(window, "open").mockReturnValue(newWindow);
        const downloads = [];
        jest.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function () {
            downloads.push({ href: this.href, download: this.download });
        });

        $("#saveAsImageBtn").click();
        const [options, callback] = mockWhiteboard.getImageDataBase64.mock.calls[0];
        expect(options).toEqual({ imageFormat: "jpeg", drawBackgroundGrid: true });
        callback(IMAGE_DATA);
        jest.advanceTimersByTime(0);

        expect(window.open).toHaveBeenCalledWith("about:blank");
        expect(downloads).toEqual([{ href: IMAGE_DATA, download: "whiteboard.jpeg" }]);
        expect(body.appendChild).toHaveBeenCalledTimes(1);
        expect(body.removeChild).toHaveBeenCalledTimes(1);
        expect(window.postMessage).not.toHaveBeenCalled();

        expect(newWindow.close).not.toHaveBeenCalled();
        jest.advanceTimersByTime(100);
        expect(newWindow.close).toHaveBeenCalledTimes(1);
    });

    test("Hands the image to the embedding page during a conversation", () => {
        open();
        jest.spyOn(window, "open");
        tellFromModule({ isAgent: true, isAgentInConversation: true, customerUse: "No" });

        $("#saveAsImageBtn").click();
        mockWhiteboard.getImageDataBase64.mock.calls[0][1](IMAGE_DATA);

        expect(window.postMessage).toHaveBeenCalledTimes(1);
        const [message, target] = window.postMessage.mock.calls[0];
        expect(JSON.parse(message)).toEqual({ sender: "whiteboard", image: IMAGE_DATA });
        expect(target).toBe("*");
        expect(window.open).not.toHaveBeenCalled();
    });
});

describe("inserting an image", () => {
    const uploads = () => $.ajax.mock.calls.map(([options]) => options);

    test("Asks for a file", () => {
        open();

        $("#addImgToCanvasBtn").click();

        expect(alertTexts()).toEqual([
            "Bitte wählen Sie ein Bild oder PDF aus oder verwenden Sie Drag&Drop.",
        ]);
        expect($("#manualFileUpload").attr("type")).toBe("file");
    });

    test("Asks in English for another language", () => {
        open("/?whiteboardid=board1&lang=en");

        $("#addImgToCanvasBtn").click();

        expect(alertTexts()).toEqual(["Please select an image or PDF or use Drag&Drop."]);
    });

    test("Does not ask while the whiteboard is locked", () => {
        const page = open();
        page.ReadOnlyService.activateReadOnlyMode();

        $("#addImgToCanvasBtn").click();

        expect($(".basicalert")).toHaveLength(0);
    });

    test("Closes the dialog with OK or with the x in its header", () => {
        open();

        $("#addImgToCanvasBtn").click();
        $(".basicalert .okbtn").click();
        expect($(".basicalert")).toHaveLength(0);

        $("#addImgToCanvasBtn").click();
        $(".basicalert .closeAlert").click();
        expect($(".basicalert")).toHaveLength(0);
    });

    test("Uploads the chosen image and adds it to the whiteboard", () => {
        open("/?whiteboardid=board1&accesstoken=secret");

        const file = chooseFile("Photo.PNG");
        expect($(".basicalert")).toHaveLength(0);
        expect(readers[0].read).toEqual(["dataURL", file]);
        finishReading(IMAGE_DATA);

        expect(uploads()).toHaveLength(1);
        expect(uploads()[0]).toMatchObject({
            type: "POST",
            url: "http://localhost/api/upload",
            data: { imagedata: IMAGE_DATA, wid: "board1", date: NOW, at: "secret" },
        });

        uploads()[0].success("done");
        expect(mockWhiteboard.addImgToCanvasByUrl).toHaveBeenCalledWith(
            "de",
            `http://localhost/uploads/read-only-id/read-only-id_${NOW}.png`
        );
    });

    test("Uploads below the sub directory of a reverse proxy", () => {
        open("/wb/?whiteboardid=board1");

        chooseFile("photo.jpg");
        finishReading(IMAGE_DATA);
        uploads()[0].success("done");

        expect(uploads()[0].url).toBe("http://localhost/wb/api/upload");
        expect(mockWhiteboard.addImgToCanvasByUrl).toHaveBeenCalledWith(
            "de",
            `http://localhost/wb/uploads/read-only-id/read-only-id_${NOW}.png`
        );
    });

    test("Uploads below the sub directory when the address carries a slash after it", () => {
        open("/wb/?whiteboardid=board1&title=Anliegen%2FBeratung#a/b");

        chooseFile("photo.jpg");
        finishReading(IMAGE_DATA);
        uploads()[0].success("done");

        expect(mockIo).toHaveBeenCalledWith("", { path: "/wb/ws-api" });
        expect(uploads()[0].url).toBe("http://localhost/wb/api/upload");
        expect(mockWhiteboard.addImgToCanvasByUrl).toHaveBeenCalledWith(
            "de",
            `http://localhost/wb/uploads/read-only-id/read-only-id_${NOW}.png`
        );
    });

    test("Hands over the path of an uploaded image when an image address is configured", () => {
        open("/wb/?whiteboardid=board1", { imageURL: "https://images.example" });

        chooseFile("photo.jpg");
        finishReading(IMAGE_DATA);
        uploads()[0].success("done");

        // the whiteboard puts the configured address in front of it
        expect(mockWhiteboard.addImgToCanvasByUrl).toHaveBeenCalledWith(
            "de",
            `/uploads/read-only-id/read-only-id_${NOW}.png`
        );
    });

    test("Reports a failed upload", () => {
        open();
        chooseFile("photo.jpg");
        finishReading(IMAGE_DATA);

        uploads()[0].error({ status: 500 });

        expect(alertTexts()).toEqual(['Failed to upload frame: {"status":500}']);
        expect(mockWhiteboard.addImgToCanvasByUrl).not.toHaveBeenCalled();
    });

    test.each([
        ["de", "Einfügen nicht möglich.Keine gültige Datei ausgewählt!"],
        ["en", "Unable to insert.Selected file is not valid!"],
    ])("Rejects a file that is neither image nor PDF (%s)", (lang, message) => {
        open("/?whiteboardid=board1&lang=" + lang);

        chooseFile("notes.txt");

        expect(alertTexts()).toEqual([message]);
        expect(readers).toHaveLength(0);
    });

    test("Ignores the chosen file if the whiteboard got locked meanwhile", () => {
        const page = open();
        $("#addImgToCanvasBtn").click();
        page.ReadOnlyService.activateReadOnlyMode();

        const input = document.getElementById("manualFileUpload");
        Object.defineProperty(input, "files", { value: [new File(["content"], "photo.png")] });
        input.dispatchEvent(new Event("change"));

        expect(readers).toHaveLength(0);
        expect($(".basicalert")).toHaveLength(0);
    });

    describe("from a PDF", () => {
        async function choosePdf(pdf) {
            mockGetDocument.mockReturnValue({ promise: Promise.resolve(pdf) });
            const file = chooseFile("Contract.PDF");
            expect(readers[0].read).toEqual(["arrayBuffer", file]);
            finishReading(new Uint8Array([37, 80, 68, 70]).buffer);
            await flushPromises();
        }

        test("Shows the first page and lets the user pick another one", async () => {
            open();
            const pdf = createPdf(3);

            await choosePdf(pdf);

            expect(mockGetDocument).toHaveBeenCalledWith({
                data: new Uint8Array([37, 80, 68, 70]),
            });
            expect($(".basicalert").text()).toContain("PDF zu Bild");
            expect($(".basicalert .htmlcontent").text()).toContain("Hochladen ins Whiteboard");
            expect(
                $(".basicalert option")
                    .toArray()
                    .map((option) => option.value)
            ).toEqual(["1", "2", "3"]);
            expect(mockI2svg).toHaveBeenCalled();
            expect(pdf.getPage).toHaveBeenCalledWith(1);
            expect(pdf.pdfPage.getViewport).toHaveBeenCalledWith({ scale: 1.5 });
            const [renderContext] = pdf.pdfPage.render.mock.calls[0];
            expect(renderContext.viewport).toEqual({ width: 300, height: 400 });
            expect(renderContext.canvasContext).toBeDefined();
            expect($(".basicalert img").attr("src")).toBe("data:image/jpeg;base64,CANVAS");

            $(".basicalert select").val("2").trigger("change");
            await flushPromises();
            expect(pdf.getPage).toHaveBeenLastCalledWith(2);
        });

        test("Uploads the shown page as an image", async () => {
            open();
            await choosePdf(createPdf(1));

            $(".basicalert .htmlcontent button").click();

            expect($(".basicalert")).toHaveLength(0);
            expect(uploads()).toHaveLength(1);
            expect(uploads()[0].data.imagedata).toBe("data:image/jpeg;base64,CANVAS");
        });

        test("Does not upload before the page is rendered", async () => {
            open();
            await choosePdf(createPdf(1, new Promise(() => {})));

            $(".basicalert .htmlcontent button").click();

            expect($(".basicalert")).toHaveLength(1);
            expect(uploads()).toHaveLength(0);
        });

        test("Cancels without uploading", async () => {
            open();
            await choosePdf(createPdf(1));

            expect($(".basicalert .okbtn").text()).toBe("Abbrechen");
            $(".basicalert .okbtn").click();

            expect($(".basicalert")).toHaveLength(0);
            expect(uploads()).toHaveLength(0);
        });

        test("Uses English texts for another language", async () => {
            open("/?whiteboardid=board1&lang=en");

            await choosePdf(createPdf(1));

            expect($(".basicalert").text()).toContain("PDF to image");
            expect($(".basicalert .htmlcontent").text()).toContain("Page");
            expect($(".basicalert .htmlcontent").text()).toContain("Upload to whiteboard");
            expect($(".basicalert .okbtn").text()).toBe("Cancel");
        });

        test.each([
            [
                "de",
                "Fehler beim Laden des PDFs als Bild! Prüfen Sie, ob es eine gültige Datei ist!",
            ],
            ["en", "Error loading pdf as image! Check that it's a valid file!"],
        ])("Reports a file that is no valid PDF (%s)", async (lang, message) => {
            jest.spyOn(console, "error").mockImplementation(() => {});
            open("/?whiteboardid=board1&lang=" + lang);
            const reason = new Error("Invalid PDF structure");
            mockGetDocument.mockReturnValue({ promise: Promise.reject(reason) });

            chooseFile("broken.pdf");
            finishReading(new ArrayBuffer(4));
            await flushPromises();

            expect(alertTexts()).toEqual([message]);
            expect(console.error).toHaveBeenCalledWith(reason);
        });
    });

    describe("by drag&drop", () => {
        const image = () => new File(["content"], "photo.webp");

        test("Shows where to drop while a file is dragged over the whiteboard", () => {
            open();

            const entered = dragEvent("dragenter", [image()]);
            expect(mockWhiteboard.dropIndicator.show).toHaveBeenCalledTimes(1);
            expect(entered.preventDefault).toHaveBeenCalled();

            // entering a child element comes before leaving the parent
            dragEvent("dragenter", [image()]);
            dragEvent("dragleave", [image()]);
            expect(mockWhiteboard.dropIndicator.hide).not.toHaveBeenCalled();

            dragEvent("dragleave", [image()]);
            expect(mockWhiteboard.dropIndicator.hide).toHaveBeenCalledTimes(1);
        });

        test("Shows nothing if no file is dragged", () => {
            open();

            dragEvent("dragenter", []);
            dragEvent("dragleave", []);

            expect(mockWhiteboard.dropIndicator.show).not.toHaveBeenCalled();
            expect(mockWhiteboard.dropIndicator.hide).not.toHaveBeenCalled();
        });

        test("Uploads a dropped image", () => {
            open();
            const file = image();
            dragEvent("dragenter", [file]);

            const dropped = dragEvent("drop", [file]);
            finishReading(IMAGE_DATA);

            expect(dropped.preventDefault).toHaveBeenCalled();
            expect(mockWhiteboard.dropIndicator.hide).toHaveBeenCalledTimes(1);
            expect(uploads()).toHaveLength(1);
            expect(uploads()[0].data.imagedata).toBe(IMAGE_DATA);

            // the counter starts anew: one enter and one leave hide the indicator again
            dragEvent("dragenter", [file]);
            dragEvent("dragleave", [file]);
            expect(mockWhiteboard.dropIndicator.hide).toHaveBeenCalledTimes(2);
        });

        test("Ignores a drop without files", () => {
            open();

            dragEvent("drop", []);

            expect(readers).toHaveLength(0);
            expect($(".basicalert")).toHaveLength(0);
            expect(mockWhiteboard.dropIndicator.hide).toHaveBeenCalledTimes(1);
        });

        test("Ignores drag&drop while the whiteboard is locked", () => {
            const page = open();
            page.ReadOnlyService.activateReadOnlyMode();

            dragEvent("dragenter", [image()]);
            dragEvent("dragleave", [image()]);
            dragEvent("drop", [image()]);

            expect(mockWhiteboard.dropIndicator.show).not.toHaveBeenCalled();
            expect(mockWhiteboard.dropIndicator.hide).not.toHaveBeenCalled();
            expect(readers).toHaveLength(0);
        });

        test.each(["dragover", "drop"])("Keeps the browser from opening a file on %s", (type) => {
            open();
            const event = new Event(type, { cancelable: true });

            window.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(true);
        });
    });

    describe("from the clipboard", () => {
        function paste(clipboardData, properties = {}) {
            const event = Object.assign(new Event("paste"), { clipboardData }, properties);
            window.dispatchEvent(event);
        }
        const imageItem = (file) => ({ type: "image/png", getAsFile: () => file });
        const textItem = { type: "text/plain" };

        test("Uploads a pasted image", () => {
            open();
            const file = new File(["content"], "image.png");

            paste({ items: [textItem, imageItem(file)] });
            expect(readers[0].read).toEqual(["dataURL", file]);
            finishReading(IMAGE_DATA);

            expect(uploads()).toHaveLength(1);
            expect(uploads()[0].data.imagedata).toBe(IMAGE_DATA);
            expect($(".basicalert")).toHaveLength(0);
        });

        test.each([
            [
                "de",
                "Bitte ziehen Sie das Bild oder die PDF in das Whiteboard. (Browser erlauben kein Kopieren aus dem Dateisystem)",
            ],
            [
                "en",
                "Please Drag&Drop the image or pdf into the whiteboard. (Browsers don't allow copy/paste from the filesystem directly)",
            ],
        ])("Explains drag&drop if the clipboard holds no image (%s)", (lang, message) => {
            open("/?whiteboardid=board1&lang=" + lang);

            paste({ items: [textItem] });

            expect(alertTexts()).toEqual([message]);
        });

        test("Explains drag&drop if the clipboard offers no items", () => {
            open();

            paste({});

            expect(alertTexts()).toHaveLength(1);
        });

        test.each(["whiteboardTextBtn", "whiteboardStickyBtn"])(
            "Leaves pasted text to the text box of %s",
            (buttonId) => {
                open();
                $("#" + buttonId).click();

                paste({ items: [textItem] });

                expect($(".basicalert")).toHaveLength(0);
            }
        );

        test("Ignores pasting while a dialog is open", () => {
            open();
            $("#addImgToCanvasBtn").click();

            paste({ items: [imageItem(new File(["content"], "image.png"))] });

            expect(readers).toHaveLength(0);
            expect($(".basicalert")).toHaveLength(1);
        });

        test("Ignores paste events without clipboard or from another origin", () => {
            open();

            paste(undefined);
            paste({ items: [textItem] }, { origin: "https://example.org" });

            expect($(".basicalert")).toHaveLength(0);
        });
    });
});

describe("whiteboard file", () => {
    function chooseWhiteboardFile() {
        const file = new File(["[]"], "whiteboard.json");
        Object.defineProperty(document.getElementById("myFile"), "files", {
            value: [file],
            configurable: true,
        });
        $("#myFile").trigger("change");
        return file;
    }

    test("Loads the steps of a JSON file into the whiteboard", () => {
        open();
        const steps = [{ t: "line", d: [1, 2, 3, 4] }];

        const file = chooseWhiteboardFile();
        expect(readers[0].read).toEqual(["text", file]);
        finishReading(JSON.stringify(steps));

        expect(mockWhiteboard.loadJsonData).toHaveBeenCalledWith(steps);
    });

    test("Reports a file that is no JSON", () => {
        open();

        chooseWhiteboardFile();
        finishReading("not json");

        expect(alertTexts()).toEqual(["File was not a valid JSON!"]);
        expect(mockWhiteboard.loadJsonData).not.toHaveBeenCalled();
    });
});

describe("color pickers", () => {
    const DEFAULT_COLORS = [
        "rgba(0, 0, 0, 1)",
        "rgba(255, 255, 255, 1)",
        "rgba(255, 0, 0, 1)",
        "rgba(0, 255, 0, 1)",
        "rgba(0, 0, 255, 1)",
        "rgba(255, 255, 0, 1)",
        "rgba(255, 0, 255, 1)",
    ];
    const savedColors = () => JSON.parse(window.localStorage.getItem("savedColors"));

    class Color {
        constructor(value) {
            this.hslaString = value;
        }
    }

    /**
     * Open a picker as the library does: it puts its template into the page and then calls
     * onOpen with the picker as "this".
     * @param {object} picker one of mockPickers
     * @param {number} left position of the popup in a window that is 1000 px wide
     */
    function openPicker(picker, left = 100) {
        document.body.style.width = "1000px";
        if (!picker.domElement) {
            const wrapper = $(picker.options.template).appendTo(picker.options.parent);
            wrapper.css("width", "200px");
            picker.domElement = wrapper[0];
            picker.color = new Color(picker.options.color);
            picker._setColor = jest.fn();
        }
        setElementRect(picker.domElement, { left, width: 200 });
        picker.options.onOpen.call(picker, picker.color);
        return $(picker.domElement);
    }

    test("Creates one picker for the draw color and one for the text background", () => {
        open();

        expect(mockPickers).toHaveLength(2);
        expect(mockPickers[0].options).toMatchObject({
            parent: document.getElementById("whiteboardColorpicker"),
            color: "#000000",
        });
        expect(mockPickers[1].options).toMatchObject({
            parent: document.getElementById("textboxBackgroundColorPicker"),
            color: "#f5f587",
        });
    });

    test("Applies the picked colors to the whiteboard", () => {
        open();

        mockPickers[0].options.onChange({ rgbaString: "rgba(1, 2, 3, 1)" });
        mockPickers[1].options.onChange({ rgbaString: "rgba(4, 5, 6, 1)" });

        expect(mockWhiteboard.setDrawColor).toHaveBeenCalledWith("rgba(1, 2, 3, 1)");
        expect(mockWhiteboard.setTextBackgroundColor).toHaveBeenCalledWith("rgba(4, 5, 6, 1)");
    });

    test("Starts with a default palette and keeps a saved one", () => {
        open();
        expect(savedColors()).toEqual(DEFAULT_COLORS);
        cleanupDom();

        window.localStorage.setItem("savedColors", JSON.stringify(["rgba(9, 9, 9, 1)"]));
        open();
        expect(savedColors()).toEqual(["rgba(9, 9, 9, 1)"]);
    });

    test("Adds a confirmed draw color to the palette and reopens the picker with it", () => {
        open();
        const [drawPicker] = mockPickers;

        drawPicker.options.onDone({ rgbaString: "rgba(1, 2, 3, 1)" });

        expect(savedColors()).toEqual([...DEFAULT_COLORS, "rgba(1, 2, 3, 1)"]);
        expect(drawPicker.destroy).toHaveBeenCalledTimes(1);
        expect(mockPickers).toHaveLength(3);
        expect(mockPickers[2].options).toMatchObject({
            parent: document.getElementById("whiteboardColorpicker"),
            color: "rgba(1, 2, 3, 1)",
        });
    });

    test("Adds a confirmed text background to the palette and reopens the picker with it", () => {
        open();
        const backgroundPicker = mockPickers[1];

        backgroundPicker.options.onDone({ rgbaString: "rgba(4, 5, 6, 1)" });

        expect(savedColors()).toEqual([...DEFAULT_COLORS, "rgba(4, 5, 6, 1)"]);
        expect(backgroundPicker.destroy).toHaveBeenCalledTimes(1);
        expect(mockPickers).toHaveLength(3);
        expect(mockPickers[2].options).toMatchObject({
            parent: document.getElementById("textboxBackgroundColorPicker"),
            color: "rgba(4, 5, 6, 1)",
        });
    });

    test("Does not add a text background twice", () => {
        open();

        mockPickers[1].options.onDone({ rgbaString: "rgba(255, 0, 0, 1)" });

        expect(savedColors()).toEqual(DEFAULT_COLORS);
        expect(mockPickers).toHaveLength(3);
    });

    test("Does not add a color twice", () => {
        open();

        mockPickers[0].options.onDone({ rgbaString: "rgba(255, 0, 0, 1)" });

        expect(savedColors()).toEqual(DEFAULT_COLORS);
    });

    test("Shows the palette when a picker opens", () => {
        open();
        const [drawPicker] = mockPickers;

        const wrapper = openPicker(drawPicker);
        expect(wrapper.find(".picker_palette .picker_splotch")).toHaveLength(7);

        wrapper.find(".picker_splotch").eq(2).click();
        expect(drawPicker._setColor).toHaveBeenCalledWith("rgba(255, 0, 0, 1)");

        // opening again does not duplicate the palette
        openPicker(drawPicker);
        expect(wrapper.find(".picker_splotch")).toHaveLength(7);
    });

    test("Removes a color from the palette", () => {
        open();
        const wrapper = openPicker(mockPickers[0]);

        wrapper.find(".picker_splotch").eq(1).find(".removeColor").click();

        expect(wrapper.find(".picker_splotch")).toHaveLength(6);
        expect(savedColors()).toEqual(DEFAULT_COLORS.filter((color, index) => index !== 1));
    });

    test("Removes exactly the clicked colors when several are removed in a row", () => {
        open();
        const wrapper = openPicker(mockPickers[0]);

        wrapper.find(".picker_splotch").first().find(".removeColor").click();
        wrapper.find(".picker_splotch").last().find(".removeColor").click();
        wrapper.find(".picker_splotch").eq(1).find(".removeColor").click();

        expect(wrapper.find(".picker_splotch")).toHaveLength(4);
        expect(savedColors()).toEqual([
            "rgba(255, 255, 255, 1)",
            "rgba(0, 255, 0, 1)",
            "rgba(0, 0, 255, 1)",
            "rgba(255, 255, 0, 1)",
        ]);
    });

    test("Keeps a color the other picker added while a color is removed", () => {
        open();
        const wrapper = openPicker(mockPickers[0]);
        mockPickers[1].options.onDone({ rgbaString: "rgba(4, 5, 6, 1)" });

        wrapper.find(".picker_splotch").eq(1).find(".removeColor").click();

        expect(savedColors()).toEqual([
            ...DEFAULT_COLORS.filter((color, index) => index !== 1),
            "rgba(4, 5, 6, 1)",
        ]);
    });

    test("Opens the popup to the left if it would leave the window on the right", () => {
        open();

        const insideWindow = openPicker(mockPickers[0], 100);
        expect(insideWindow.hasClass("popup_right")).toBe(true);
        expect(insideWindow.hasClass("popup_left")).toBe(false);

        const outsideWindow = openPicker(mockPickers[0], 900);
        expect(outsideWindow.hasClass("popup_left")).toBe(true);
        expect(outsideWindow.hasClass("popup_right")).toBe(false);
    });
});
