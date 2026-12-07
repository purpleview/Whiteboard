// Opens the whiteboard of src/js/whiteboard.js in jsdom for a test (see test/dom.js).
// The test file itself has to mock "@fortawesome/fontawesome-svg-core" and "html2canvas".
const { $, installDom, runAnimationFrames, serverConfig } = require("./dom");

const START_TIME = Date.UTC(2026, 0, 1, 12);

const DISPLAY_NAME = "Jörg";
// main.js passes the name as Base64 of its URI encoding; this one needs no padding, which
// the whiteboard would remove
const USERNAME = Buffer.from(encodeURIComponent(DISPLAY_NAME)).toString("base64");

/**
 * Round coordinates: positions taken from mouse events carry a tiny floating point error.
 * @param {number[]} values
 * @returns {number[]}
 */
function round(values) {
    return values.map((value) => Math.round(value * 1000) / 1000);
}

/**
 * Load fresh modules and the whiteboard into the page.
 * Time is faked and starts at START_TIME; animation frames run inside the helpers below.
 *
 * @param {object} options
 * @param {boolean} options.readOnly open a read-only whiteboard, it stays locked
 * @param {object} options.settings overrides of the settings given to loadWhiteboard()
 * @param {object} options.common overrides of the frontend config of the server
 * @param {{width: number, height: number}} options.viewport size of the browser window
 * @returns {object} the page: modules, the 2D context stub of the canvas, the list "sent" of
 *     everything handed to the send function, and helpers
 */
function openWhiteboard({ readOnly = false, settings = {}, common = {}, viewport } = {}) {
    jest.useFakeTimers({ doNotFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    jest.setSystemTime(START_TIME);
    installDom(viewport);

    const page = { sent: [] };
    jest.isolateModules(() => {
        page.whiteboard = require("../src/js/whiteboard").default;
        page.ReadOnlyService = require("../src/js/services/ReadOnlyService").default;
        page.ConfigService = require("../src/js/services/ConfigService").default;
        page.InfoService = require("../src/js/services/InfoService").default;
    });
    page.ConfigService.initFromServer(serverConfig(common, { isReadOnly: readOnly }));
    page.ConfigService.refreshUserCountDependant(1);
    if (!readOnly) page.ReadOnlyService.deactivateReadOnlyMode();

    page.whiteboard.loadWhiteboard("#whiteboardContainer", {
        whiteboardId: "board1",
        username: USERNAME,
        backgroundGridUrl: "./images/bg_grid.png",
        // the whiteboard keeps changing the object it sends, so keep a copy
        sendFunction: (content) => page.sent.push(JSON.parse(JSON.stringify(content))),
        ...settings,
    });
    page.ctx = page.whiteboard.ctx;

    // jsdom loads no images: remember the image elements the whiteboard creates from here on
    // and report them as loaded on request. Canvases are remembered to look at their content.
    const pendingImages = [];
    page.createdCanvases = [];
    const createElement = document.createElement.bind(document);
    jest.spyOn(document, "createElement").mockImplementation((tagName, options) => {
        const element = createElement(tagName, options);
        if (tagName === "img") pendingImages.push(element);
        if (tagName === "canvas") page.createdCanvases.push(element);
        return element;
    });

    /** Let the images requested so far finish loading. */
    page.finishLoadingImages = () => {
        pendingImages.splice(0).forEach((image) => image.onload());
        runAnimationFrames();
    };

    /** Let the images requested so far fail to load. */
    page.failLoadingImages = () => {
        pendingImages.splice(0).forEach((image) => image.onerror && image.onerror());
        runAnimationFrames();
    };

    /**
     * Trigger a mouse event on the layer that receives the drawing gestures.
     * 100 ms pass before the event, enough for the pointer throttling to let it through.
     */
    page.mouse = (type, x, y, { wait = 100, target = page.whiteboard.mouseOverlay } = {}) => {
        jest.advanceTimersByTime(wait);
        $(target).trigger($.Event(type, { offsetX: x, offsetY: y }));
        runAnimationFrames();
    };

    /** Press at "from", move to "to" and release there. */
    page.drag = (from, to) => {
        page.mouse("mousedown", from[0], from[1]);
        page.mouse("mousemove", to[0], to[1]);
        page.mouse("mouseup", to[0], to[1]);
    };

    /** Handle an event as it arrives from the server. */
    page.remote = (content, isNewData = true) => {
        page.whiteboard.handleEventsAndData(content, isNewData);
        runAnimationFrames();
    };

    /** Everything sent with the given tool, e.g. "line" or "cursor". */
    page.sentOf = (tool) => page.sent.filter((content) => content.t === tool);

    /** Everything sent that changes the drawing, i.e. without the cursor positions. */
    page.sentDrawings = () => page.sent.filter((content) => content.t !== "cursor");

    return page;
}

module.exports = { openWhiteboard, round, START_TIME, DISPLAY_NAME, USERNAME };
