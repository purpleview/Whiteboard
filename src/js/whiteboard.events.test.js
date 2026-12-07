/**
 * @jest-environment jsdom
 */
// Events of other users, loading stored boards, undo/redo, clearing and exporting
jest.mock("@fortawesome/fontawesome-svg-core", () => ({ dom: { i2svg: jest.fn() } }));
jest.mock("html2canvas", () => jest.fn());

import html2canvas from "html2canvas";
import { $, cleanupDom, runAnimationFrames, setElementRect } from "../../test/dom";
import { openWhiteboard, round, DISPLAY_NAME, USERNAME } from "../../test/whiteboardHarness";

let page;
let whiteboard;
let ctx;

function open(options) {
    page = openWhiteboard(options);
    whiteboard = page.whiteboard;
    ctx = page.ctx;
}

function near(value) {
    return expect.closeTo(value, 3);
}

// text as the whiteboard encodes it for setTextboxText
function base64(html) {
    return Buffer.from(html, "utf8").toString("base64");
}

function textBox(id) {
    return whiteboard.textContainer.find("#" + id);
}

beforeEach(() => {
    jest.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
    cleanupDom();
    jest.useRealTimers();
    jest.restoreAllMocks();
    jest.clearAllMocks();
});

describe("drawings of other users", () => {
    beforeEach(() => open());

    test("Draws a line given by two points", () => {
        page.remote({ t: "line", d: [1, 2, 30, 40], c: "red", th: 2 });

        expect(ctx.moveTo).toHaveBeenCalledWith(1, 2);
        expect(ctx.lineTo).toHaveBeenCalledWith(30, 40);
        expect(ctx.strokes).toEqual([
            expect.objectContaining({ strokeStyle: "red", lineWidth: 2, lineCap: "round" }),
        ]);
    });

    test("Draws a pen segment between its two middle points", () => {
        page.remote({ t: "pen", d: [0, 0, 10, 10, 40, 50, 60, 60], c: "blue", th: 3 });

        expect(ctx.moveTo).toHaveBeenCalledWith(10, 10);
        // 50 px long, in steps of 5 px
        expect(ctx.lineTo).toHaveBeenCalledTimes(10);
        expect(ctx.lineTo).toHaveBeenLastCalledWith(near(40), near(50));
        expect(ctx.strokes).toEqual([
            expect.objectContaining({ strokeStyle: "blue", lineWidth: 3 }),
        ]);
    });

    test("Draws a dot for a pen segment without length", () => {
        page.remote({ t: "pen", d: [10, 10, 10, 10, 10, 10, 20, 10], c: "blue", th: 3 });

        expect(ctx.lineTo.mock.calls).toEqual([[10, 10]]);
        expect(ctx.stroke).toHaveBeenCalledTimes(1);
    });

    test("Draws a rectangle between two corners", () => {
        page.remote({ t: "rect", d: [10, 20, 110, 220], c: "green", th: 4 });

        expect(ctx.rect).toHaveBeenCalledWith(10, 20, 100, 200);
        expect(ctx.strokes).toEqual([
            expect.objectContaining({ strokeStyle: "green", lineWidth: 4 }),
        ]);
    });

    test("Draws a circle around its center", () => {
        page.remote({ t: "circle", d: [100, 120, 50], c: "orange", th: 5 });

        expect(ctx.arc).toHaveBeenCalledWith(100, 120, 50, 0, 2 * Math.PI, false);
        expect(ctx.strokes).toEqual([
            expect.objectContaining({ strokeStyle: "orange", lineWidth: 5 }),
        ]);
    });

    test("Erases along a line with twice the thickness", () => {
        page.remote({ t: "eraser", d: [1, 2, 30, 40], th: 5 });

        expect(ctx.moveTo).toHaveBeenCalledWith(1, 2);
        expect(ctx.lineTo).toHaveBeenCalledWith(30, 40);
        expect(ctx.strokes).toEqual([
            expect.objectContaining({ lineWidth: 10, globalCompositeOperation: "destination-out" }),
        ]);
        expect(ctx.globalCompositeOperation).toBe("source-over");
    });

    test("Erases a rectangular area", () => {
        page.remote({ t: "eraseRec", d: [10, 20, 100, 200] });

        expect(ctx.rect).toHaveBeenCalledWith(10, 20, 100, 200);
        expect(ctx.fills).toEqual([
            expect.objectContaining({ globalCompositeOperation: "destination-out" }),
        ]);
        expect(ctx.globalCompositeOperation).toBe("source-over");
    });

    test("Moves a rectangular area", () => {
        page.remote({ t: "recSelect", d: [10, 20, 300, 150, 100, 60] });

        const [movedContent, left, top] = ctx.drawImage.mock.calls[0];
        expect(movedContent.contextStub.drawImage).toHaveBeenCalledWith(
            whiteboard.canvas,
            10,
            20,
            100,
            60,
            0,
            0,
            100,
            60
        );
        expect([movedContent.width, movedContent.height]).toEqual([100, 60]);
        expect([left, top]).toEqual([300, 150]);
        // the old place is cut out
        expect(ctx.rect).toHaveBeenCalledWith(10, 20, 100, 60);
        expect(ctx.fills).toHaveLength(1);
    });

    describe("while the own view is moved", () => {
        beforeEach(() => {
            whiteboard.viewCoords = { x: 50, y: 20 };
        });

        test("Shifts a line", () => {
            page.remote({ t: "line", d: [1, 2, 30, 40], c: "red", th: 2 });

            expect(ctx.moveTo).toHaveBeenCalledWith(51, 22);
            expect(ctx.lineTo).toHaveBeenCalledWith(80, 60);
        });

        test("Shifts a pen segment", () => {
            page.remote({ t: "pen", d: [0, 0, 10, 10, 40, 50, 60, 60], c: "blue", th: 3 });

            expect(ctx.moveTo).toHaveBeenCalledWith(60, 30);
            expect(ctx.lineTo).toHaveBeenLastCalledWith(near(90), near(70));
        });

        test("Shifts a rectangle and keeps its size", () => {
            page.remote({ t: "rect", d: [10, 20, 110, 220], c: "green", th: 4 });

            expect(ctx.rect).toHaveBeenCalledWith(60, 40, 100, 200);
        });

        test("Shifts a circle", () => {
            page.remote({ t: "circle", d: [100, 120, 50], c: "orange", th: 5 });

            expect(ctx.arc).toHaveBeenCalledWith(150, 140, 50, 0, 2 * Math.PI, false);
        });

        test("Shifts an eraser line", () => {
            page.remote({ t: "eraser", d: [1, 2, 30, 40], th: 5 });

            expect(ctx.moveTo).toHaveBeenCalledWith(51, 22);
            expect(ctx.lineTo).toHaveBeenCalledWith(80, 60);
        });

        test("Shifts an erased area", () => {
            page.remote({ t: "eraseRec", d: [10, 20, 100, 200] });

            expect(ctx.rect).toHaveBeenCalledWith(60, 40, 100, 200);
        });

        test("Shifts both ends of a moved area", () => {
            page.remote({ t: "recSelect", d: [10, 20, 300, 150, 100, 60] });

            const [movedContent, left, top] = ctx.drawImage.mock.calls[0];
            expect(movedContent.contextStub.drawImage.mock.calls[0].slice(1, 3)).toEqual([60, 40]);
            expect([left, top]).toEqual([350, 170]);
            expect(ctx.rect).toHaveBeenCalledWith(60, 40, 100, 60);
        });
    });
});

describe("images of other users", () => {
    beforeEach(() => open());

    test("Draws an image onto the canvas once it is loaded", () => {
        page.remote({ t: "addImgBG", draw: "1", url: "/uploads/a.png", d: [30, 40, 5, 6, 0] });
        expect(ctx.drawImage).not.toHaveBeenCalled();

        page.finishLoadingImages();

        const [image, left, top, width, height] = ctx.drawImage.mock.calls[0];
        expect(image.getAttribute("src")).toBe("/uploads/a.png");
        expect([left, top, width, height]).toEqual([5, 6, 30, 40]);
    });

    test("Accepts the numbers as text, as the REST API delivers them", () => {
        page.remote({
            t: "addImgBG",
            draw: "1",
            url: "/uploads/a.png",
            d: ["30", "40", "5", "6", "0"],
        });
        page.finishLoadingImages();

        expect(ctx.drawImage.mock.calls[0].slice(1)).toEqual([5, 6, 30, 40]);
    });

    test("Draws a rotated image around its center", () => {
        page.remote({ t: "addImgBG", draw: "1", url: "/uploads/a.png", d: [30, 40, 5, 6, 1.5] });
        page.finishLoadingImages();

        expect(ctx.translate).toHaveBeenCalledWith(20, 26);
        expect(ctx.rotate).toHaveBeenCalledWith(1.5);
        expect(ctx.drawImage.mock.calls[0].slice(1)).toEqual([-15, -20, 30, 40]);
        // the rotation must not affect later drawings
        expect(ctx.save).toHaveBeenCalledTimes(1);
        expect(ctx.restore).toHaveBeenCalledTimes(1);
    });

    test("Shifts a drawn image while the own view is moved", () => {
        whiteboard.viewCoords = { x: 50, y: 20 };

        page.remote({ t: "addImgBG", draw: "1", url: "/uploads/a.png", d: [30, 40, 5, 6, 0] });
        page.finishLoadingImages();

        expect(ctx.drawImage.mock.calls[0].slice(1)).toEqual([55, 26, 30, 40]);
    });

    test("Puts a background image behind the canvas", () => {
        page.remote({ t: "addImgBG", draw: "0", url: "/uploads/a.png", d: [30, 40, 5, 6, 0.5] });

        const images = whiteboard.imgContainer.find("img");
        expect(images).toHaveLength(1);
        expect(images.attr("src")).toBe("/uploads/a.png");
        expect(images[0].style).toMatchObject({
            width: "30px",
            height: "40px",
            left: "5px",
            top: "6px",
            position: "absolute",
            transform: "rotate(0.5rad)",
        });
        expect(ctx.drawImage).not.toHaveBeenCalled();
    });

    test("Shifts a background image while the own view is moved", () => {
        whiteboard.viewCoords = { x: 50, y: 20 };

        page.remote({ t: "addImgBG", draw: "0", url: "/uploads/a.png", d: [30, 40, 5, 6, 0] });

        expect(whiteboard.imgContainer.find("img")[0].style).toMatchObject({
            left: "55px",
            top: "26px",
        });
    });

    test.each(["0", "1"])("Keeps only the address of an image URL (draw=%s)", (draw) => {
        const url = 'a.png" onerror="alert(1)" onload="alert(2)';

        page.remote({ t: "addImgBG", draw, url, d: [30, 40, 5, 6, 0] });
        page.finishLoadingImages();

        const image =
            draw === "0" ? whiteboard.imgContainer.find("img")[0] : ctx.drawImage.mock.calls[0][0];
        expect(image.getAttributeNames().sort()).toEqual(draw === "0" ? ["src", "style"] : ["src"]);
    });
});

describe("textboxes of other users", () => {
    beforeEach(() => open());

    function addTextBox(id = "tx1", isStickyNote = false) {
        page.remote({ t: "addTextBox", d: ["red", "yellow", 2, 50, 60, id, isStickyNote] });
    }

    test("Adds a textbox at its place with its colors and font size", () => {
        addTextBox();

        const box = textBox("tx1");
        expect(box).toHaveLength(1);
        expect(box.hasClass("textBox")).toBe(true);
        expect(box.hasClass("stickyNote")).toBe(false);
        expect(box[0].style).toMatchObject({
            left: "50px",
            top: "60px",
            position: "absolute",
            backgroundColor: "yellow",
        });
        expect(box.find(".textContent")[0].style).toMatchObject({ fontSize: "2em", color: "red" });
    });

    test("Marks a sticky note", () => {
        addTextBox("tx1", true);

        expect(textBox("tx1").hasClass("stickyNote")).toBe(true);
    });

    test("Shifts a new textbox while the own view is moved", () => {
        whiteboard.viewCoords = { x: 50, y: 20 };

        addTextBox();

        expect(textBox("tx1")[0].style).toMatchObject({ left: "100px", top: "80px" });
    });

    test("Cannot be edited unless a text tool is selected", () => {
        addTextBox("tx1");
        whiteboard.setTool("text");
        addTextBox("tx2");

        expect(textBox("tx1").find(".textContent").attr("contenteditable")).toBe("true");
        expect(textBox("tx2").find(".textContent").attr("contenteditable")).toBe("true");
        whiteboard.setTool("pen");
        expect(textBox("tx1").find(".textContent").attr("contenteditable")).toBe("false");
        expect(textBox("tx2").find(".textContent").attr("contenteditable")).toBe("false");
    });

    test("Shows the text of a textbox including umlauts and line breaks", () => {
        addTextBox();

        page.remote({ t: "setTextboxText", d: ["tx1", base64("Grüße<div>zweite Zeile</div>")] });

        expect(textBox("tx1").find(".textContent").html()).toBe("Grüße<div>zweite Zeile</div>");
    });

    test("Replaces the text with every update", () => {
        addTextBox();
        page.remote({ t: "setTextboxText", d: ["tx1", base64("first")] });

        page.remote({ t: "setTextboxText", d: ["tx1", base64("second")] });

        expect(textBox("tx1").find(".textContent").text()).toBe("second");
    });

    test("Removes a textbox", () => {
        addTextBox("tx1");
        addTextBox("tx2");

        page.remote({ t: "removeTextbox", d: ["tx1"] });

        expect(textBox("tx1")).toHaveLength(0);
        expect(textBox("tx2")).toHaveLength(1);
    });

    test("Moves a textbox", () => {
        addTextBox();

        // top comes first here
        page.remote({ t: "setTextboxPosition", d: ["tx1", 300, 200] });

        expect(textBox("tx1")[0].style).toMatchObject({ left: "200px", top: "300px" });
    });

    test("Shifts a moved textbox while the own view is moved", () => {
        addTextBox();
        whiteboard.viewCoords = { x: 50, y: 20 };

        page.remote({ t: "setTextboxPosition", d: ["tx1", 300, 200] });

        expect(textBox("tx1")[0].style).toMatchObject({ left: "250px", top: "320px" });
    });

    test("Changes the font size, the font color and the background of a textbox", () => {
        addTextBox("tx1");
        addTextBox("tx2");

        page.remote({ t: "setTextboxFontSize", d: ["tx1", 5] });
        page.remote({ t: "setTextboxFontColor", d: ["tx1", "blue"] });
        page.remote({ t: "setTextboxBackgroundColor", d: ["tx1", "green"] });

        expect(textBox("tx1").find(".textContent")[0].style).toMatchObject({
            fontSize: "5em",
            color: "blue",
            backgroundColor: "green",
        });
        expect(textBox("tx2").find(".textContent")[0].style).toMatchObject({
            fontSize: "2em",
            color: "red",
        });
    });
});

describe("cursors of other users", () => {
    const OTHER = Buffer.from(encodeURIComponent("Ben")).toString("base64");

    beforeEach(() => open());

    function badges() {
        return whiteboard.cursorContainer.find(".userbadge");
    }

    test("Shows a badge with the name of the user", () => {
        page.remote({ t: "cursor", event: "move", d: [100, 200], username: USERNAME });

        expect(badges()).toHaveLength(1);
        expect(badges().text()).toBe(DISPLAY_NAME);
    });

    test("Puts a new badge above the cursor", () => {
        page.remote({ t: "cursor", event: "move", d: [100, 200], username: USERNAME });

        expect(badges()[0].style).toMatchObject({ left: "100px", top: "185px" });
    });

    test("Moves the badge with the cursor", () => {
        page.remote({ t: "cursor", event: "move", d: [100, 200], username: USERNAME });

        page.remote({ t: "cursor", event: "move", d: [300, 400], username: USERNAME });

        expect(badges()).toHaveLength(1);
        expect(badges()[0].style).toMatchObject({ left: "300px", top: "385px" });
    });

    test("Shifts the badge while the own view is moved", () => {
        page.remote({ t: "cursor", event: "move", d: [100, 200], username: USERNAME });
        whiteboard.viewCoords = { x: 50, y: 20 };

        page.remote({ t: "cursor", event: "move", d: [300, 400], username: USERNAME });

        expect(badges()[0].style).toMatchObject({ left: "350px", top: "405px" });
    });

    test("Shows one badge per user", () => {
        page.remote({ t: "cursor", event: "move", d: [100, 200], username: USERNAME });
        page.remote({ t: "cursor", event: "move", d: [300, 400], username: OTHER });

        expect(
            badges()
                .toArray()
                .map((badge) => badge.textContent)
        ).toEqual([DISPLAY_NAME, "Ben"]);
    });

    test("Removes the badge when the cursor leaves the board", () => {
        page.remote({ t: "cursor", event: "move", d: [100, 200], username: USERNAME });
        page.remote({ t: "cursor", event: "move", d: [300, 400], username: OTHER });

        page.remote({ t: "cursor", event: "out", username: USERNAME });

        expect(
            badges()
                .toArray()
                .map((badge) => badge.textContent)
        ).toEqual(["Ben"]);
    });

    test("userLeftWhiteboard removes the badge of that user", () => {
        page.remote({ t: "cursor", event: "move", d: [100, 200], username: USERNAME });
        page.remote({ t: "cursor", event: "move", d: [300, 400], username: OTHER });

        whiteboard.userLeftWhiteboard(OTHER);

        expect(
            badges()
                .toArray()
                .map((badge) => badge.textContent)
        ).toEqual([DISPLAY_NAME]);
    });

    test("refreshUserBadges removes all badges", () => {
        page.remote({ t: "cursor", event: "move", d: [100, 200], username: USERNAME });
        page.remote({ t: "cursor", event: "move", d: [300, 400], username: OTHER });

        whiteboard.refreshUserBadges();

        expect(badges()).toHaveLength(0);
    });

    test("Does not keep cursor positions as part of the drawing", () => {
        page.remote({ t: "cursor", event: "move", d: [100, 200], username: USERNAME });

        expect(whiteboard.drawBuffer).toEqual([]);
    });
});

describe("events that carry markup instead of names, ids and colors", () => {
    const MARKUP = '<img src="x" onerror="alert(1)">';
    const ATTRIBUTE = '" onmouseover="alert(1)';

    beforeEach(() => open());

    function badges() {
        return whiteboard.cursorContainer.find(".userbadge");
    }

    // a name as main.js and the whiteboard encode it
    function encodeName(name) {
        return Buffer.from(encodeURIComponent(name))
            .toString("base64")
            .replace(/[^0-9a-z]/gi, "");
    }

    function elementsWithHandlers(container) {
        return container
            .find("*")
            .filter((index, element) =>
                element.getAttributeNames().some((name) => name.startsWith("on"))
            );
    }

    test("Shows markup in a user name as text", () => {
        page.remote({ t: "cursor", event: "move", d: [100, 200], username: encodeName(MARKUP) });

        expect(badges()).toHaveLength(1);
        expect(badges().text()).toBe(MARKUP);
        expect(badges().find("img")).toHaveLength(0);
    });

    test.each([
        ["markup", 'a"><img src="x" onerror="alert(1)">'],
        ["a selector", "a, .userbadge"],
        ["a blank", "a onmouseover=alert(1)"],
        ["no text", { toString: () => "a" }],
        ["nothing", undefined],
    ])("Ignores a cursor whose encoded user name is %s", (description, username) => {
        page.remote({ t: "cursor", event: "move", d: [100, 200], username: USERNAME });

        page.remote({ t: "cursor", event: "move", d: [300, 400], username });
        page.remote({ t: "cursor", event: "out", username });

        expect(badges()).toHaveLength(1);
        expect(badges().text()).toBe(DISPLAY_NAME);
        expect(whiteboard.cursorContainer.find("img")).toHaveLength(0);
        expect(elementsWithHandlers(whiteboard.cursorContainer)).toHaveLength(0);
    });

    test.each([
        ["is no Base64 text", "abcde"],
        ["is no URI encoded text", Buffer.from("%E0%A4").toString("base64")],
    ])("Shows a badge without text for a user name that %s", (description, username) => {
        page.remote({ t: "cursor", event: "move", d: [100, 200], username });

        expect(badges()).toHaveLength(1);
        expect(badges().text()).toBe("");
        expect(badges().hasClass(username)).toBe(true);
    });

    test.each([
        ["the font color", ["red" + ATTRIBUTE, "yellow", 2, 50, 60, "tx1", false]],
        ["the background color", ["red", "yellow;" + ATTRIBUTE, 2, 50, 60, "tx1", false]],
        ["the font size", ["red", "yellow", "2em;" + ATTRIBUTE, 50, 60, "tx1", false]],
        ["the left position", ["red", "yellow", 2, "50px;" + ATTRIBUTE, 60, "tx1", false]],
        ["the top position", ["red", "yellow", 2, 50, "60px;" + ATTRIBUTE, "tx1", false]],
    ])("Adds a textbox without event handlers for markup as %s", (description, data) => {
        page.remote({ t: "addTextBox", d: data });

        expect(textBox("tx1")).toHaveLength(1);
        expect(textBox("tx1")[0].getAttributeNames().sort()).toEqual(["class", "id", "style"]);
        expect(elementsWithHandlers(whiteboard.textContainer)).toHaveLength(0);
    });

    test.each([
        ["markup", "tx1" + ATTRIBUTE],
        ["a selector", "tx1, .textBox"],
        ["the id of another element", "toolbar"],
        ["no text", 5],
        ["nothing", undefined],
    ])("Adds no textbox whose id is %s", (description, id) => {
        page.remote({ t: "addTextBox", d: ["red", "yellow", 2, 50, 60, id, false] });

        expect(whiteboard.textContainer.children()).toHaveLength(0);
        expect(whiteboard.drawBuffer).toEqual([]);
    });

    test.each([
        ["setTextboxText", [base64("changed")]],
        ["removeTextbox", []],
        ["setTextboxPosition", [300, 400]],
        ["setTextboxFontSize", [5]],
        ["setTextboxFontColor", ["blue"]],
        ["setTextboxBackgroundColor", ["green"]],
    ])("Ignores %s with a selector instead of the id of a textbox", (tool, values) => {
        page.remote({ t: "addTextBox", d: ["red", "yellow", 2, 50, 60, "tx1", false] });
        page.remote({ t: "setTextboxText", d: ["tx1", base64("text")] });
        const before = textBox("tx1")[0].outerHTML;
        const remembered = whiteboard.drawBuffer.length;

        page.remote({ t: tool, d: ["nothing, .textBox", ...values] });
        page.remote({ t: tool });

        expect(textBox("tx1")).toHaveLength(1);
        expect(textBox("tx1")[0].outerHTML).toBe(before);
        expect(whiteboard.drawBuffer).toHaveLength(remembered);
    });
});

describe("events that name another element of the page instead of a textbox", () => {
    beforeEach(() => open());

    test.each([
        ["removeTextbox", []],
        ["setTextboxText", [base64("changed")]],
        ["setTextboxPosition", [300, 400]],
        ["setTextboxFontSize", [5]],
        ["setTextboxFontColor", ["blue"]],
        ["setTextboxBackgroundColor", ["green"]],
    ])("Leaves the toolbar and the board alone for %s", (tool, values) => {
        const before = document.body.innerHTML;

        page.remote({ t: tool, d: ["toolbar", ...values] });
        page.remote({ t: tool, d: ["whiteboardContainer", ...values] });

        expect($("#toolbar")).toHaveLength(1);
        expect($("#whiteboardContainer")).toHaveLength(1);
        expect(document.body.innerHTML).toBe(before);
        expect(whiteboard.drawBuffer).toEqual([]);
    });
});

describe("remembering events", () => {
    beforeEach(() => open());

    test("Keeps a new event with the draw id and user name it came with", () => {
        const event = { t: "rect", d: [1, 2, 3, 4], c: "red", th: 2, drawId: 7, username: "ben" };

        page.remote(event);

        expect(whiteboard.drawBuffer).toEqual([event]);
    });

    test("Counts an event without user as an own one with the current draw id", () => {
        whiteboard.drawId = 3;

        page.remote({ t: "rect", d: [1, 2, 3, 4], c: "red", th: 2 });

        expect(whiteboard.drawBuffer[0]).toMatchObject({ drawId: 3, username: USERNAME });
    });

    test("Does not keep an event that is only replayed", () => {
        page.remote({ t: "rect", d: [1, 2, 3, 4], c: "red", th: 2 }, false);

        expect(ctx.rect).toHaveBeenCalledTimes(1);
        expect(whiteboard.drawBuffer).toEqual([]);
    });
});

describe("clearing", () => {
    function drawSomething() {
        whiteboard.setTool("line");
        page.drag([10, 10], [50, 50]);
        page.remote({ t: "addTextBox", d: ["red", "yellow", 2, 50, 60, "tx1", false] });
        page.remote({ t: "addImgBG", draw: "0", url: "/uploads/a.png", d: [30, 40, 5, 6, 0] });
        whiteboard.undoBuffer.push({ t: "rect" });
        page.sent.length = 0;
    }

    function expectEmptyBoard(clearCanvas) {
        expect(clearCanvas).toHaveBeenCalledTimes(1);
        expect(whiteboard.textContainer.children()).toHaveLength(0);
        expect(whiteboard.imgContainer.children()).toHaveLength(0);
        expect(whiteboard.drawBuffer).toEqual([]);
        expect(whiteboard.undoBuffer).toEqual([]);
        expect(whiteboard.drawId).toBe(0);
    }

    test("clearWhiteboard empties the board and tells the others", () => {
        open();
        drawSomething();
        // assigning the height is how the canvas gets cleared
        const clearCanvas = jest.spyOn(whiteboard.canvas, "height", "set");

        whiteboard.clearWhiteboard();

        expectEmptyBoard(clearCanvas);
        expect(page.sent).toEqual([expect.objectContaining({ t: "clear", wid: "board1" })]);
    });

    test("clearWhiteboard does nothing on a locked whiteboard", () => {
        open();
        drawSomething();
        page.ReadOnlyService.activateReadOnlyMode();
        const clearCanvas = jest.spyOn(whiteboard.canvas, "height", "set");

        whiteboard.clearWhiteboard();

        expect(clearCanvas).not.toHaveBeenCalled();
        expect(whiteboard.drawBuffer).toHaveLength(3);
        expect(page.sent).toEqual([]);
    });

    test("Empties the board when another user cleared it", () => {
        open();
        drawSomething();
        const clearCanvas = jest.spyOn(whiteboard.canvas, "height", "set");

        page.remote({ t: "clear" });

        expectEmptyBoard(clearCanvas);
        expect(page.sent).toEqual([]);
    });
});

describe("undo and redo", () => {
    function drawTwoLines() {
        whiteboard.setTool("line");
        page.drag([10, 10], [50, 50]);
        page.drag([100, 100], [150, 150]);
        page.sent.length = 0;
        ctx.moveTo.mockClear();
    }

    function bufferedLines() {
        return whiteboard.drawBuffer.map((event) => round(event.d));
    }

    test("Undo takes back the last own action, redraws the rest and tells the others", () => {
        open();
        drawTwoLines();
        const clearCanvas = jest.spyOn(whiteboard.canvas, "height", "set");

        whiteboard.undoWhiteboardClick();
        runAnimationFrames();

        expect(page.sent).toEqual([expect.objectContaining({ t: "undo" })]);
        expect(bufferedLines()).toEqual([[50, 50, 10, 10]]);
        expect(clearCanvas).toHaveBeenCalledTimes(1);
        expect(ctx.moveTo.mock.calls).toEqual([[near(50), near(50)]]);
    });

    test("Undo takes back all events of one pen stroke", () => {
        open();
        whiteboard.setTool("pen");
        page.mouse("mousedown", 10, 10);
        page.mouse("mousemove", 20, 10);
        page.mouse("mousemove", 30, 10);
        page.mouse("mouseup", 40, 10);
        whiteboard.setTool("line");
        page.drag([100, 100], [150, 150]);

        whiteboard.undoWhiteboardClick();
        whiteboard.undoWhiteboardClick();

        expect(whiteboard.drawBuffer).toEqual([]);
        expect(whiteboard.undoBuffer.map((event) => event.t)).toEqual([
            "line",
            "pen",
            "pen",
            "pen",
        ]);
    });

    test("Redo brings back the action undone last", () => {
        open();
        drawTwoLines();
        whiteboard.undoWhiteboardClick();
        whiteboard.undoWhiteboardClick();
        runAnimationFrames();
        page.sent.length = 0;
        ctx.moveTo.mockClear();

        whiteboard.redoWhiteboardClick();
        runAnimationFrames();

        expect(page.sent).toEqual([expect.objectContaining({ t: "redo" })]);
        expect(bufferedLines()).toEqual([[50, 50, 10, 10]]);
        expect(ctx.moveTo.mock.calls).toEqual([[near(50), near(50)]]);
        expect(whiteboard.undoBuffer.map((event) => round(event.d))).toEqual([
            [150, 150, 100, 100],
        ]);
    });

    test("Undo leaves the actions of other users alone", () => {
        open();
        drawTwoLines();
        page.remote({ t: "rect", d: [1, 2, 3, 4], c: "red", th: 2, username: "ben", drawId: 9 });

        whiteboard.undoWhiteboardClick();

        expect(whiteboard.drawBuffer.map((event) => event.t)).toEqual(["line", "rect"]);
    });

    test("Undo without own actions changes nothing", () => {
        open();
        page.remote({ t: "rect", d: [1, 2, 3, 4], c: "red", th: 2, username: "ben", drawId: 9 });

        whiteboard.undoWhiteboardClick();

        expect(whiteboard.drawBuffer).toHaveLength(1);
        expect(whiteboard.undoBuffer).toEqual([]);
    });

    test("Redo without an undone action changes nothing", () => {
        open();
        drawTwoLines();

        whiteboard.redoWhiteboardClick();

        expect(whiteboard.drawBuffer).toHaveLength(2);
    });

    test("Keeps at most 1000 undone events", () => {
        open();
        for (let i = 0; i < 1005; i++) {
            whiteboard.drawBuffer.push({ t: "pen", d: [i], username: USERNAME, drawId: 1 });
        }

        whiteboard.undoWhiteboard();

        expect(whiteboard.undoBuffer).toHaveLength(1000);
    });

    test("Undo and redo do nothing on a locked whiteboard", () => {
        open();
        drawTwoLines();
        page.ReadOnlyService.activateReadOnlyMode();

        whiteboard.undoWhiteboardClick();
        whiteboard.redoWhiteboardClick();

        expect(page.sent).toEqual([]);
        expect(whiteboard.drawBuffer).toHaveLength(2);
    });

    test("Takes back the last action of another user on that user's undo", () => {
        open();
        drawTwoLines();
        page.remote({ t: "rect", d: [1, 2, 3, 4], c: "red", th: 2, username: "ben", drawId: 9 });
        page.remote({ t: "circle", d: [1, 2, 3], c: "red", th: 2, username: "ben", drawId: 10 });

        page.remote({ t: "undo", username: "ben" });

        expect(whiteboard.drawBuffer.map((event) => event.t)).toEqual(["line", "line", "rect"]);
    });

    test("Brings back the action of another user on that user's redo", () => {
        open();
        page.remote({ t: "rect", d: [1, 2, 3, 4], c: "red", th: 2, username: "ben", drawId: 9 });
        page.remote({ t: "undo", username: "ben" });
        ctx.rect.mockClear();

        page.remote({ t: "redo", username: "ben" });

        expect(whiteboard.drawBuffer.map((event) => event.t)).toEqual(["rect"]);
        expect(ctx.rect).toHaveBeenCalledWith(1, 2, 2, 2);
    });

    describe("with an image on the canvas, which every redraw waits for", () => {
        const OTHER = Buffer.from("Ben").toString("base64");

        beforeEach(() => {
            open();
            page.remote({
                t: "addImgBG",
                draw: "1",
                url: "/uploads/a.png",
                d: [30, 40, 5, 6, 0],
                username: OTHER,
                drawId: 0,
            });
            page.finishLoadingImages();
            page.remote({ t: "addTextBox", d: ["red", "yellow", 2, 5, 6, "tx1", false] });
            page.remote({
                t: "line",
                d: [1, 2, 3, 4],
                c: "red",
                th: 2,
                username: OTHER,
                drawId: 1,
            });
            page.remote({
                t: "rect",
                d: [1, 2, 3, 4],
                c: "red",
                th: 2,
                username: OTHER,
                drawId: 2,
            });
            ctx.stroke.mockClear();
        });

        test("Draws what comes after the image once when two redraws overlap", () => {
            // the second undo arrives while the first redraw still waits for the image
            page.remote({ t: "undo", username: OTHER });
            page.remote({ t: "undo", username: OTHER });
            page.finishLoadingImages();

            expect(textBox("tx1")).toHaveLength(1);
            expect(ctx.stroke).not.toHaveBeenCalled();

            page.remote({ t: "redo", username: OTHER });
            page.remote({ t: "redo", username: OTHER });
            page.finishLoadingImages();

            expect(textBox("tx1")).toHaveLength(1);
            expect(ctx.stroke).toHaveBeenCalledTimes(2);
        });

        test("Draws what comes after an image that cannot be loaded", () => {
            page.remote({ t: "undo", username: OTHER });
            expect(textBox("tx1")).toHaveLength(0);

            page.failLoadingImages();

            expect(textBox("tx1")).toHaveLength(1);
            expect(ctx.stroke).toHaveBeenCalledTimes(1);
        });
    });

    test("Redraws the background images after an undo", () => {
        open();
        page.remote({
            t: "addImgBG",
            draw: "0",
            url: "/uploads/a.png",
            d: [30, 40, 5, 6, 0],
            username: "ben",
            drawId: 3,
        });
        whiteboard.setTool("line");
        page.drag([10, 10], [50, 50]);

        whiteboard.undoWhiteboardClick();
        runAnimationFrames();

        expect(whiteboard.imgContainer.find("img")).toHaveLength(1);
    });
});

describe("loading a stored board", () => {
    test("Draws and remembers the stored events", () => {
        open();

        whiteboard.loadData([
            { t: "rect", d: [10, 20, 110, 220], c: "red", th: 2, username: "ben", drawId: 0 },
            { t: "addTextBox", d: ["red", "yellow", 2, 50, 60, "tx1", false], username: "ben" },
            { t: "setTextboxText", d: ["tx1", base64("hello")], username: "ben", drawId: 1 },
        ]);
        runAnimationFrames();

        expect(ctx.rect).toHaveBeenCalledWith(10, 20, 100, 200);
        expect(textBox("tx1").find(".textContent").text()).toBe("hello");
        expect(whiteboard.drawBuffer).toHaveLength(3);
        expect(page.sent).toEqual([]);
    });

    test("Continues counting after the highest own draw id", () => {
        open();

        whiteboard.loadData([
            { t: "rect", d: [1, 2, 3, 4], username: USERNAME, drawId: 4 },
            { t: "rect", d: [1, 2, 3, 4], username: "ben", drawId: 20 },
            { t: "rect", d: [1, 2, 3, 4], username: USERNAME, drawId: 2 },
        ]);

        expect(whiteboard.drawId).toBe(5);
    });

    test("Waits for an image on the canvas before it draws what comes after it", () => {
        open();

        whiteboard.loadData([
            { t: "line", d: [1, 2, 3, 4], c: "red", th: 2 },
            { t: "addImgBG", draw: "1", url: "/uploads/a.png", d: [30, 40, 5, 6, 0] },
            { t: "eraser", d: [5, 6, 7, 8], th: 2 },
            { t: "rect", d: [10, 20, 110, 220], c: "red", th: 2 },
        ]);
        runAnimationFrames();
        // an eraser stroke drawn before the image would not erase the image
        expect(ctx.stroke).toHaveBeenCalledTimes(1);
        expect(whiteboard.drawBuffer.map((event) => event.t)).toEqual(["line", "addImgBG"]);

        page.finishLoadingImages();

        expect(ctx.drawImage).toHaveBeenCalledTimes(1);
        expect(ctx.stroke).toHaveBeenCalledTimes(3);
        expect(whiteboard.drawBuffer.map((event) => event.t)).toEqual([
            "line",
            "addImgBG",
            "eraser",
            "rect",
        ]);
    });
});

describe("importing a JSON file", () => {
    const steps = () => [
        { t: "line", d: [1, 2, 3, 4], c: "red", th: 2 },
        { t: "rect", d: [10, 20, 110, 220], c: "red", th: 2 },
    ];

    test("Draws the steps and sends each of them as an own action", () => {
        open();
        whiteboard.drawId = 5;
        const done = jest.fn();

        whiteboard.loadJsonData(steps(), done);
        runAnimationFrames();

        expect(ctx.stroke).toHaveBeenCalledTimes(2);
        expect(page.sent.map((event) => [event.t, event.username, event.drawId])).toEqual([
            ["line", USERNAME, 5],
            ["rect", USERNAME, 5],
        ]);
        expect(whiteboard.drawBuffer).toHaveLength(2);
        expect(done).toHaveBeenCalledTimes(1);
        // the import is one action for undo; the next action gets a new id
        expect(whiteboard.drawId).toBe(6);
    });

    test("Neither sends nor remembers a step that names no textbox", () => {
        open();
        const done = jest.fn();

        whiteboard.loadJsonData(
            [
                { t: "setTextboxText" },
                { t: "addTextBox", d: ["red", "yellow", 2, 5, 6, "toolbar", false] },
                { t: "line", d: [1, 2, 3, 4], c: "red", th: 2 },
                { t: "removeTextbox", d: ["toolbar"] },
            ],
            done
        );
        runAnimationFrames();

        expect(page.sent.map((event) => event.t)).toEqual(["line"]);
        expect(whiteboard.drawBuffer.map((event) => event.t)).toEqual(["line"]);
        expect($("#toolbar")).toHaveLength(1);
        expect(done).toHaveBeenCalledTimes(1);

        // the text of a textbox is still remembered afterwards
        page.remote({ t: "addTextBox", d: ["red", "yellow", 2, 5, 6, "tx1", false] });
        page.remote({ t: "setTextboxText", d: ["tx1", base64("text")] });
        expect(whiteboard.drawBuffer.map((event) => event.t)).toEqual([
            "line",
            "addTextBox",
            "setTextboxText",
        ]);
    });

    test("Works without a callback", () => {
        open();

        whiteboard.loadJsonData(steps());

        expect(page.sent).toHaveLength(2);
    });

    test("Reports the end only after an image at the end is loaded", () => {
        open();
        const done = jest.fn();

        whiteboard.loadJsonData(
            [...steps(), { t: "addImgBG", draw: "1", url: "/uploads/a.png", d: [30, 40, 5, 6, 0] }],
            done
        );
        runAnimationFrames();
        expect(done).not.toHaveBeenCalled();

        page.finishLoadingImages();

        expect(done).toHaveBeenCalledTimes(1);
        expect(page.sent.map((event) => event.t)).toEqual(["line", "rect", "addImgBG"]);
    });
});

describe("exporting as JSON", () => {
    test("Returns the drawing events without user, board and draw id", () => {
        open();
        whiteboard.setTool("line");
        whiteboard.setDrawColor("red");
        page.drag([10, 10], [50, 50]);
        page.remote({ t: "circle", d: [1, 2, 3], c: "blue", th: 2, username: "ben", drawId: 9 });

        const exported = JSON.parse(whiteboard.getImageDataJson());

        expect(exported).toEqual([
            { t: "line", d: [near(50), near(50), near(10), near(10)], c: "red", th: 4 },
            { t: "circle", d: [1, 2, 3], c: "blue", th: 2 },
        ]);
        // the board itself still knows who drew what
        expect(whiteboard.drawBuffer[1]).toMatchObject({ username: "ben", drawId: 9 });
    });

    test("Returns an empty list for an empty board", () => {
        open();

        expect(JSON.parse(whiteboard.getImageDataJson())).toEqual([]);
    });

    test("Can be imported again", () => {
        open();
        whiteboard.setTool("line");
        page.drag([10, 10], [50, 50]);
        const exported = JSON.parse(whiteboard.getImageDataJson());
        whiteboard.clearWhiteboard();
        page.sent.length = 0;
        ctx.moveTo.mockClear();

        whiteboard.loadJsonData(exported);
        runAnimationFrames();

        expect(ctx.moveTo).toHaveBeenCalledWith(near(50), near(50));
        expect(page.sentOf("line")).toHaveLength(1);
    });
});

describe("exporting as an image", () => {
    const OriginalImage = window.Image;
    let gridImages;

    beforeEach(() => {
        // the export starts when the image of the background grid is loaded
        gridImages = [];
        window.Image = function () {
            gridImages.push(this);
        };
        open();
        whiteboard.mouseOverlay.css({ width: "1000px", height: "800px" });
    });

    afterEach(() => {
        window.Image = OriginalImage;
    });

    function exportImage(options) {
        const callback = jest.fn();
        whiteboard.getImageDataBase64(options, callback);
        const exportCanvas = page.createdCanvases[page.createdCanvases.length - 1];
        return { callback, exportCanvas, exportCtx: exportCanvas.getContext("2d") };
    }

    test("Returns a PNG of the canvas by default", () => {
        const { callback, exportCanvas, exportCtx } = exportImage({});
        expect(gridImages[0].src).toBe("./images/bg_grid.png");
        expect(callback).not.toHaveBeenCalled();

        gridImages[0].onload();

        expect([exportCanvas.width, exportCanvas.height]).toEqual([1000, 800]);
        expect(exportCtx.drawImage.mock.calls).toEqual([[whiteboard.canvas, 0, 0]]);
        // PNG stays transparent
        expect(exportCtx.fillRect).not.toHaveBeenCalled();
        expect(callback.mock.calls).toEqual([["data:image/png;base64,CANVAS"]]);
    });

    test("Fills a JPEG with white, it has no transparency", () => {
        const { callback, exportCtx } = exportImage({ imageFormat: "jpeg" });

        gridImages[0].onload();

        expect(exportCtx.fillRect.mock.calls).toEqual([[0, 0, 1000, 800]]);
        expect(exportCtx.fillStyle).toBe("#FFFFFF");
        expect(callback.mock.calls).toEqual([["data:image/jpeg;base64,CANVAS"]]);
    });

    test("Paints the background grid on request", () => {
        const { exportCtx } = exportImage({ drawBackgroundGrid: true });

        gridImages[0].onload();

        expect(exportCtx.createPattern).toHaveBeenCalledWith(gridImages[0], "repeat");
        expect(exportCtx.fillRect.mock.calls).toEqual([[0, 0, 1000, 800]]);
        expect(exportCtx.fillStyle).toEqual({ image: gridImages[0], repetition: "repeat" });
        // only the grid is translucent
        expect(exportCtx.globalAlpha).toBe(1);
    });

    test("Paints the background images below the drawing", () => {
        page.remote({ t: "addImgBG", draw: "0", url: "/uploads/a.png", d: [30, 40, 5, 6, 0] });
        const backgroundImage = whiteboard.imgContainer.find("img")[0];
        setElementRect(backgroundImage, { left: 5, top: 6 });
        const { exportCtx } = exportImage({});

        gridImages[0].onload();

        expect(exportCtx.drawImage.mock.calls).toEqual([
            [backgroundImage, 5, 6, 30, 40],
            [whiteboard.canvas, 0, 0],
        ]);
    });

    test("Paints the textboxes on top and returns the image when all of them are rendered", async () => {
        page.remote({ t: "addTextBox", d: ["red", "yellow", 2, 50, 60, "tx1", false] });
        page.remote({ t: "addTextBox", d: ["red", "yellow", 2, 70, 80, "tx2", false] });
        setElementRect(textBox("tx1")[0], { left: 50, top: 60 });
        setElementRect(textBox("tx2")[0], { left: 70, top: 80 });
        const rendered = [];
        html2canvas.mockImplementation(
            (element) =>
                new Promise((resolve) => rendered.push(() => resolve("canvas of " + element.id)))
        );
        const { callback, exportCtx } = exportImage({});

        gridImages[0].onload();

        expect(html2canvas).toHaveBeenCalledWith(textBox("tx1")[0], {
            backgroundColor: "rgba(0, 0, 0, 0)",
            removeContainer: true,
        });
        expect(html2canvas).toHaveBeenCalledTimes(2);
        rendered[1]();
        await Promise.resolve();
        expect(callback).not.toHaveBeenCalled();

        rendered[0]();
        await Promise.resolve();

        expect(exportCtx.drawImage.mock.calls).toEqual([
            [whiteboard.canvas, 0, 0],
            ["canvas of tx2", 70, 80],
            ["canvas of tx1", 50, 60],
        ]);
        expect(callback.mock.calls).toEqual([["data:image/png;base64,CANVAS"]]);
    });
});

describe("smallest screen of all users", () => {
    function frame() {
        return whiteboard.backgroundGrid.children();
    }

    function smallestScreen(w, h) {
        page.InfoService.updateInfoFromServer({
            nbConnectedUsers: 2,
            smallestScreenResolution: { w, h },
        });
    }

    test("Marks the area every user can see when another screen is smaller", () => {
        open();
        smallestScreen(800, 600);

        whiteboard.updateSmallestScreenResolution("en");

        expect(frame()).toHaveLength(2);
        expect(frame()[0].style).toMatchObject({ width: "800px", height: "600px" });
        expect(frame()[0].style.borderRight).toContain("dotted");
        expect(frame()[1].textContent).toBe("Smallest screen");
        expect(frame()[1].style.left).toBe("805px");
    });

    test("Labels the area in German", () => {
        open();
        smallestScreen(800, 600);

        whiteboard.updateSmallestScreenResolution("de");

        expect(frame()[1].textContent).toBe("Kleinster Bildschirm");
    });

    test.each([
        ["narrower", 800, 900],
        ["lower", 1200, 600],
    ])("Marks the area when the other screen is only %s", (name, w, h) => {
        open();
        smallestScreen(w, h);

        whiteboard.updateSmallestScreenResolution("en");

        expect(frame()[0].style).toMatchObject({ width: w + "px", height: h + "px" });
    });

    test("Marks nothing when no screen is smaller than the own window", () => {
        open();
        smallestScreen(1000, 800);

        whiteboard.updateSmallestScreenResolution("en");

        expect(frame()).toHaveLength(0);
    });

    test("Replaces the mark when the smallest screen changes", () => {
        open();
        smallestScreen(800, 600);
        whiteboard.updateSmallestScreenResolution("en");

        smallestScreen(700, 500);
        whiteboard.updateSmallestScreenResolution("en");

        expect(frame()).toHaveLength(2);
        expect(frame()[0].style).toMatchObject({ width: "700px", height: "500px" });
    });

    test("Removes the mark when the small screen is gone", () => {
        open();
        smallestScreen(800, 600);
        whiteboard.updateSmallestScreenResolution("en");

        smallestScreen(1920, 1080);
        whiteboard.updateSmallestScreenResolution("en");

        expect(frame()).toHaveLength(0);
    });

    test("Marks nothing while the smallest screen is unknown", () => {
        open();

        whiteboard.updateSmallestScreenResolution("en");

        expect(frame()).toHaveLength(0);
    });

    test("Marks nothing when the indicator is disabled", () => {
        open({ common: { showSmallestScreenIndicator: false } });
        smallestScreen(800, 600);

        whiteboard.updateSmallestScreenResolution("en");

        expect(frame()).toHaveLength(0);
    });
});
