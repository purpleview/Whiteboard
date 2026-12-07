// Helpers for frontend tests that run in jsdom (docblock "@jest-environment jsdom").
// The application code expects jQuery as the global "$" (webpack.ProvidePlugin in the bundle).
const fs = require("fs");
const path = require("path");
const $ = require("jquery");

global.$ = global.jQuery = $;

const INDEX_HTML = fs.readFileSync(path.join(__dirname, "..", "src", "index.html"), "utf8");
const BODY_HTML = /<body[^>]*>([\s\S]*)<\/body>/.exec(INDEX_HTML)[1];

const CONTEXT_METHODS = [
    "arc",
    "beginPath",
    "closePath",
    "createPattern",
    "drawImage",
    "fill",
    "fillRect",
    "lineTo",
    "moveTo",
    "rect",
    "restore",
    "rotate",
    "save",
    "stroke",
    "translate",
];

/**
 * Stand-in for a 2D canvas context; jsdom does not implement the canvas.
 * Every method is a jest.fn(). "strokes" and "fills" hold the drawing state at each call of
 * stroke() or fill(), because that state decides what gets painted.
 */
function createContextStub() {
    const ctx = { globalCompositeOperation: "source-over", strokes: [], fills: [] };
    CONTEXT_METHODS.forEach((name) => (ctx[name] = jest.fn()));
    const snapshot = () => ({
        strokeStyle: ctx.strokeStyle,
        fillStyle: ctx.fillStyle,
        lineWidth: ctx.lineWidth,
        lineCap: ctx.lineCap,
        globalCompositeOperation: ctx.globalCompositeOperation,
    });
    ctx.stroke.mockImplementation(() => ctx.strokes.push(snapshot()));
    ctx.fill.mockImplementation(() => ctx.fills.push(snapshot()));
    ctx.createPattern.mockImplementation((image, repetition) => ({ image, repetition }));
    return ctx;
}

const animationFrames = [];

/**
 * Run the callbacks waiting for the next animation frame, including the ones they request.
 * The application draws in animation frames, so nothing shows up before this call.
 */
function runAnimationFrames() {
    while (animationFrames.length > 0) {
        animationFrames.shift()();
    }
}

/**
 * Set the size of the browser window as jQuery reads it with $(window).width() / .height().
 */
function setViewport(width, height) {
    Object.defineProperty(document.documentElement, "clientWidth", {
        value: width,
        configurable: true,
    });
    Object.defineProperty(document.documentElement, "clientHeight", {
        value: height,
        configurable: true,
    });
}

const windowListeners = [];
let originalAddEventListener = null;

/**
 * Put the body of src/index.html into the document and replace what jsdom cannot do:
 * layout (viewport size), the canvas and the animation frame (see runAnimationFrames).
 * @param {{width?: number, height?: number}} viewport size of the browser window
 */
function installDom({ width = 1000, height = 800 } = {}) {
    document.body.innerHTML = BODY_HTML;
    setViewport(width, height);
    // browsers expose elements with an id as global variables, whiteboard.js relies on that
    window.whiteboardContainer = document.getElementById("whiteboardContainer");

    window.HTMLCanvasElement.prototype.getContext = function () {
        if (!this.contextStub) this.contextStub = createContextStub();
        return this.contextStub;
    };
    window.HTMLCanvasElement.prototype.toDataURL = function (type) {
        return `data:${type};base64,CANVAS`;
    };
    animationFrames.length = 0;
    window.requestAnimationFrame = (callback) => animationFrames.push(callback);

    // jQuery UI widgets need real layout; the tests call the callbacks given to them instead
    $.fn.draggable = jest.fn(function () {
        return this;
    });
    $.fn.resizable = jest.fn(function () {
        return this;
    });
    $.fn.rotatable = jest.fn(function () {
        return this;
    });

    // remember listeners on window to remove them again, modules are loaded anew for each test
    if (!originalAddEventListener) {
        originalAddEventListener = window.addEventListener;
        window.addEventListener = function (type, listener, options) {
            windowListeners.push([type, listener, options]);
            return originalAddEventListener.call(window, type, listener, options);
        };
    }
}

/**
 * Remove everything a test left behind in the document and on window.
 */
function cleanupDom() {
    windowListeners
        .splice(0)
        .forEach(([type, listener, options]) =>
            window.removeEventListener(type, listener, options)
        );
    $(document).off();
    $(window).off();
    $(document.body).off();
    document.body.innerHTML = "";
    window.localStorage.clear();
}

/**
 * Give an element a position and size, which jsdom always reports as 0.
 * @param {Element} element
 * @param {{left?: number, top?: number, width?: number, height?: number}} rect
 */
function setElementRect(element, { left = 0, top = 0, width = 0, height = 0 }) {
    const rect = { left, top, width, height, right: left + width, bottom: top + height };
    element.getBoundingClientRect = () => rect;
    element.getClientRects = () => [rect];
}

/**
 * A config as the backend sends it after joining a whiteboard.
 * @param {object} common overrides of the frontend settings
 * @param {object} whiteboardSpecific overrides of the settings of this whiteboard
 */
function serverConfig(common = {}, whiteboardSpecific = {}) {
    return {
        common: {
            onWhiteboardLoad: { setReadOnly: false, displayInfo: false },
            showSmallestScreenIndicator: true,
            imageDownloadFormat: "png",
            drawBackgroundGrid: false,
            backgroundGridImage: "bg_grid.png",
            performance: {
                refreshInfoFreq: 5,
                pointerEventsThrottling: [{ fromUserCount: 0, minDistDelta: 1, maxFreq: 30 }],
            },
            ...common,
        },
        whiteboardSpecific: {
            correspondingReadOnlyWid: "read-only-id",
            isReadOnly: false,
            ...whiteboardSpecific,
        },
    };
}

module.exports = {
    $,
    INDEX_HTML,
    installDom,
    cleanupDom,
    runAnimationFrames,
    setViewport,
    createContextStub,
    setElementRect,
    serverConfig,
};
