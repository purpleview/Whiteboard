/**
 * @jest-environment jsdom
 */
// Own textboxes and sticky notes, placing images, switching tools, colors and thickness
jest.mock("@fortawesome/fontawesome-svg-core", () => ({ dom: { i2svg: jest.fn() } }));
jest.mock("html2canvas", () => jest.fn());

import { $, cleanupDom, runAnimationFrames, serverConfig, setElementRect } from "../../test/dom";
import { openWhiteboard, round, START_TIME, USERNAME } from "../../test/whiteboardHarness";

let page;
let whiteboard;
let ctx;

function open(options) {
    page = openWhiteboard(options);
    whiteboard = page.whiteboard;
    ctx = page.ctx;
}

function base64(html) {
    return Buffer.from(html, "utf8").toString("base64");
}

/**
 * Click on the text layer to add a textbox.
 * @returns {object} jQuery object of the new textbox
 */
function addTextBoxAt(x, y) {
    page.mouse("click", x, y, { target: whiteboard.textContainer });
    return whiteboard.textContainer.find(".textBox").last();
}

beforeEach(() => {
    jest.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
    cleanupDom();
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describe("adding a textbox", () => {
    beforeEach(() => {
        open();
        whiteboard.setTool("text");
        whiteboard.setDrawColor("red");
        whiteboard.setTextBackgroundColor("yellow");
        whiteboard.setStrokeThickness(6);
        page.sent.length = 0;
    });

    test("Adds an editable textbox where the text layer was clicked", () => {
        const box = addTextBoxAt(50, 60);

        // the id is derived from the time of the click
        expect(box.attr("id")).toBe("tx" + (START_TIME + 100));
        expect(box.hasClass("active")).toBe(true);
        expect(box.hasClass("stickyNote")).toBe(false);
        expect([parseFloat(box[0].style.left), parseFloat(box[0].style.top)]).toEqual([
            expect.closeTo(50, 3),
            expect.closeTo(60, 3),
        ]);
        expect(box[0].style.backgroundColor).toBe("yellow");
        const content = box.find(".textContent");
        expect(content.attr("contenteditable")).toBe("true");
        expect(content[0].style).toMatchObject({ color: "red", fontSize: "3em" });
    });

    test("Sends the new textbox with colors, half the thickness as font size and its place", () => {
        const box = addTextBoxAt(50, 60);

        const [event] = page.sentOf("addTextBox");
        const [color, background, fontSize, left, top, id, isStickyNote] = event.d;
        expect([color, background, fontSize, id, isStickyNote]).toEqual([
            "red",
            "yellow",
            3,
            box.attr("id"),
            false,
        ]);
        expect(round([left, top])).toEqual([50, 60]);
        expect(event).toMatchObject({ wid: "board1", username: USERNAME });
    });

    test("Remembers the new textbox as part of the drawing", () => {
        addTextBoxAt(50, 60);

        expect(whiteboard.drawBuffer.map((event) => event.t)).toEqual(["addTextBox"]);
    });

    test("Adds a sticky note with the sticky note tool", () => {
        whiteboard.setTool("stickynote");

        const box = addTextBoxAt(50, 60);

        expect(box.hasClass("stickyNote")).toBe(true);
        expect(box.find(".textContent").attr("contenteditable")).toBe("true");
        expect(page.sentOf("addTextBox")[0].d[6]).toBe(true);
    });

    test("Sends the place relative to the board when the view was moved", () => {
        whiteboard.viewCoords = { x: 50, y: 20 };

        const box = addTextBoxAt(150, 120);

        expect(round(page.sentOf("addTextBox")[0].d.slice(3, 5))).toEqual([100, 100]);
        // on the own screen the textbox appears under the mouse
        expect(Math.round(parseFloat(box[0].style.left))).toBe(150);
        expect(Math.round(parseFloat(box[0].style.top))).toBe(120);
    });

    test("Labels the icons of the textbox in English by default", () => {
        const box = addTextBoxAt(50, 60);

        expect(box.find(".removeIcon").attr("title")).toBe("Remove Textbox");
        expect(box.find(".moveIcon").attr("title")).toBe("Move Textbox");
    });

    test("Labels the icons of the textbox in German", () => {
        whiteboard.updateSmallestScreenResolution("de");

        const box = addTextBoxAt(50, 60);

        expect(box.find(".removeIcon").attr("title")).toBe("Textfeld entfernen");
        expect(box.find(".moveIcon").attr("title")).toBe("Textfeld verschieben");
    });

    test("Adds no second textbox when an existing one is clicked", () => {
        const box = addTextBoxAt(50, 60);

        box.click();

        expect(whiteboard.textContainer.find(".textBox")).toHaveLength(1);
        expect(page.sentOf("addTextBox")).toHaveLength(1);
    });
});

describe("editing a textbox", () => {
    let box;
    let id;

    beforeEach(() => {
        open();
        whiteboard.setTool("text");
        box = addTextBoxAt(50, 60);
        id = box.attr("id");
        page.sent.length = 0;
    });

    test("Sends the text while typing, including umlauts and line breaks", () => {
        box.find(".textContent").html("Grüße<div>zweite Zeile</div>").trigger("input");

        expect(page.sentOf("setTextboxText").map((event) => event.d)).toEqual([
            [id, base64("Grüße<div>zweite Zeile</div>")],
        ]);
    });

    test("The trash icon removes the textbox and sends that", () => {
        box.find(".removeIcon").click();

        expect(whiteboard.textContainer.find(".textBox")).toHaveLength(0);
        expect(page.sentOf("removeTextbox").map((event) => event.d)).toEqual([[id]]);
        expect(page.sentOf("addTextBox")).toEqual([]);
    });

    test("The delete key removes the textbox used last", () => {
        const second = addTextBoxAt(300, 300);
        box.click();
        page.sent.length = 0;

        whiteboard.delKeyAction();

        expect(page.sentOf("removeTextbox").map((event) => event.d)).toEqual([[id]]);
        expect(whiteboard.textContainer.find(".textBox").toArray()).toEqual([second[0]]);
    });

    test("Sends the new place while and after the textbox is dragged by its move icon", () => {
        const [options] = box.draggable.mock.calls[0];
        expect(options.handle).toBe(".moveIcon");
        setElementRect(box[0], { left: 300, top: 200 });

        options.drag();
        options.stop();

        // top comes first
        expect(page.sentOf("setTextboxPosition").map((event) => event.d)).toEqual([
            [id, 200, 300],
            [id, 200, 300],
        ]);
    });

    test("Sends the dragged place relative to the board when the view was moved", () => {
        const [options] = box.draggable.mock.calls[0];
        setElementRect(box[0], { left: 300, top: 200 });
        whiteboard.viewCoords = { x: 50, y: 20 };

        options.stop();

        expect(page.sentOf("setTextboxPosition")[0].d).toEqual([id, 180, 250]);
    });

    test("Sends the mouse position over a textbox as a position on the board", () => {
        setElementRect(box[0], { left: 300, top: 200 });

        page.mouse("mousemove", 5, 6, { target: box });

        expect(page.sent).toEqual([
            expect.objectContaining({
                t: "cursor",
                event: "move",
                d: [305, 206],
                username: USERNAME,
            }),
        ]);
    });

    test("Places the mouse at the right edge of the textbox over the trash icon", () => {
        setElementRect(box[0], { left: 300, top: 200 });
        box.css({ width: "100px" });

        page.mouse("mousemove", 2, 3, { target: box.find(".removeIcon") });

        expect(page.sent[0].d).toEqual([398, 203]);
    });

    test("Sends no mouse position over a textbox while an image is being placed", () => {
        whiteboard.imgDragActive = true;

        page.mouse("mousemove", 5, 6, { target: box });

        expect(page.sent).toEqual([]);
    });
});

describe("font size and colors of the active textbox", () => {
    let first;
    let second;

    function content(box) {
        return box.find(".textContent")[0].style;
    }

    beforeEach(() => {
        open();
        whiteboard.setTool("text");
        whiteboard.setDrawColor("red");
        whiteboard.setStrokeThickness(4);
        first = addTextBoxAt(50, 60);
        second = addTextBoxAt(300, 300);
        page.sent.length = 0;
    });

    test("The thickness slider changes the font size of the textbox added last", () => {
        whiteboard.setStrokeThickness(7);

        expect(page.sentOf("setTextboxFontSize").map((event) => event.d)).toEqual([
            [second.attr("id"), 3.5],
        ]);
        // half the thickness, as for a new textbox
        expect(content(second).fontSize).toBe("3.5em");
        expect(content(first).fontSize).toBe("2em");
        expect(whiteboard.thickness).toBe(7);
    });

    test("Keeps the font size of a new textbox when the slider is set to its thickness again", () => {
        whiteboard.setStrokeThickness(4);

        expect(content(second).fontSize).toBe("2em");
        expect(page.sentOf("setTextboxFontSize").map((event) => event.d)).toEqual([
            [second.attr("id"), 2],
        ]);
    });

    test("A click on a textbox makes it the one that is changed", () => {
        first.click();

        whiteboard.setDrawColor("blue");

        expect(page.sentOf("setTextboxFontColor").map((event) => event.d)).toEqual([
            [first.attr("id"), "blue"],
        ]);
        expect(content(first).color).toBe("blue");
        expect(content(second).color).toBe("red");
    });

    test("The background color picker changes the background of the active textbox", () => {
        whiteboard.setTextBackgroundColor("green");

        expect(page.sentOf("setTextboxBackgroundColor").map((event) => event.d)).toEqual([
            [second.attr("id"), "green"],
        ]);
        expect(content(second).backgroundColor).toBe("green");
        expect(content(first).backgroundColor).toBe("");
        expect($("#textboxBackgroundColorPicker")[0].style.background).toBe("green");
    });

    test("Works the same for sticky notes", () => {
        whiteboard.setTool("stickynote");
        const note = addTextBoxAt(500, 500);
        page.sent.length = 0;

        whiteboard.setStrokeThickness(9);
        whiteboard.setDrawColor("blue");
        whiteboard.setTextBackgroundColor("green");

        expect(page.sent.map((event) => [event.t, event.d])).toEqual([
            ["setTextboxFontSize", [note.attr("id"), 4.5]],
            ["setTextboxFontColor", [note.attr("id"), "blue"]],
            ["setTextboxBackgroundColor", [note.attr("id"), "green"]],
        ]);
    });

    test("Changes no textbox after the tool was switched", () => {
        whiteboard.setTool("pen");

        whiteboard.setStrokeThickness(7);
        whiteboard.setDrawColor("blue");
        whiteboard.setTextBackgroundColor("green");

        expect(page.sent).toEqual([]);
        expect(content(second)).toMatchObject({ fontSize: "2em", color: "red" });
        // the settings apply to what is drawn next
        expect(whiteboard.thickness).toBe(7);
        expect(whiteboard.drawcolor).toBe("blue");
        expect($("#whiteboardColorpicker")[0].style.background).toBe("blue");
    });

    test("Changes no textbox with a text tool when none was used yet", () => {
        whiteboard.setTool("pen");
        whiteboard.setTool("text");

        whiteboard.setStrokeThickness(7);
        whiteboard.setDrawColor("blue");
        whiteboard.setTextBackgroundColor("green");

        expect(page.sent).toEqual([]);
    });
});

describe("undo and redo with textboxes", () => {
    const OTHER = Buffer.from("Ben").toString("base64");

    beforeEach(() => {
        open();
        whiteboard.setTool("text");
    });

    function boxes() {
        return whiteboard.textContainer.find(".textBox");
    }

    function texts() {
        return boxes()
            .find(".textContent")
            .toArray()
            .map((element) => element.innerHTML);
    }

    function type(box, html) {
        box.find(".textContent").html(html).trigger("input");
    }

    function drawLine(from, to) {
        whiteboard.setTool("line");
        page.drag(from, to);
        whiteboard.setTool("text");
    }

    function undo() {
        whiteboard.undoWhiteboardClick();
        runAnimationFrames();
    }

    function redo() {
        whiteboard.redoWhiteboardClick();
        runAnimationFrames();
    }

    function rememberedTools() {
        return whiteboard.drawBuffer.map((event) => event.t);
    }

    test("Shows every textbox once after an undo and a redo", () => {
        const id = addTextBoxAt(50, 60).attr("id");
        type(boxes(), "Hello");
        drawLine([10, 10], [50, 50]);

        undo();

        expect(boxes()).toHaveLength(1);
        expect(boxes().attr("id")).toBe(id);
        expect(texts()).toEqual(["Hello"]);

        redo();

        expect(boxes()).toHaveLength(1);
        expect(texts()).toEqual(["Hello"]);
    });

    test("Shows every textbox once after an undo and a redo of another user", () => {
        addTextBoxAt(50, 60);
        addTextBoxAt(300, 300);
        page.remote({ t: "line", d: [1, 2, 3, 4], c: "red", th: 2, username: OTHER, drawId: 0 });

        page.remote({ t: "undo", username: OTHER });

        expect(boxes()).toHaveLength(2);

        page.remote({ t: "redo", username: OTHER });

        expect(boxes()).toHaveLength(2);
    });

    test("Undo removes the textbox added last and redo brings it back", () => {
        addTextBoxAt(50, 60);
        const second = addTextBoxAt(300, 300).attr("id");

        undo();

        expect(boxes()).toHaveLength(1);
        expect(boxes().attr("id")).not.toBe(second);

        redo();

        expect(boxes()).toHaveLength(2);
        expect(boxes().last().attr("id")).toBe(second);
    });

    test("Undo takes back a new textbox without the lines drawn before and after it", () => {
        drawLine([10, 10], [50, 50]);
        addTextBoxAt(50, 60);
        drawLine([100, 100], [150, 150]);

        undo();

        expect(rememberedTools()).toEqual(["line", "addTextBox"]);
        expect(boxes()).toHaveLength(1);

        undo();

        expect(rememberedTools()).toEqual(["line"]);
        expect(boxes()).toHaveLength(0);
    });

    test("Undo takes back the typed text without the textbox and the line drawn after it", () => {
        const box = addTextBoxAt(50, 60);
        type(box, "H");
        type(box, "Hello");
        drawLine([10, 10], [50, 50]);

        undo();

        expect(rememberedTools()).toEqual(["addTextBox", "setTextboxText"]);
        expect(texts()).toEqual(["Hello"]);

        undo();

        expect(texts()).toEqual([""]);

        undo();

        expect(boxes()).toHaveLength(0);
    });

    test("Counts changes of one kind to one textbox in a row as one step", () => {
        const first = addTextBoxAt(50, 60);
        type(first, "a");
        type(first, "ab");
        whiteboard.setStrokeThickness(7);
        whiteboard.setStrokeThickness(8);
        const second = addTextBoxAt(300, 300);
        type(second, "c");
        first.find(".removeIcon").click();
        drawLine([10, 10], [50, 50]);
        drawLine([100, 100], [150, 150]);

        expect(page.sentDrawings().map((event) => [event.t, event.drawId])).toEqual([
            ["addTextBox", 0],
            ["setTextboxText", 1],
            ["setTextboxText", 1],
            ["setTextboxFontSize", 2],
            ["setTextboxFontSize", 2],
            ["addTextBox", 3],
            ["setTextboxText", 4],
            ["removeTextbox", 5],
            ["line", 6],
            ["line", 7],
        ]);
    });

    test("Keeps only the latest text of a textbox, as the server does", () => {
        const box = addTextBoxAt(50, 60);
        const id = box.attr("id");
        type(box, "a");
        type(box, "ab");
        page.remote({ t: "addTextBox", d: ["red", "yellow", 2, 5, 6, "tx1", false] });
        page.remote({ t: "setTextboxText", d: ["tx1", base64("x")], username: OTHER });
        page.remote({ t: "setTextboxText", d: ["tx1", base64("xy")], username: OTHER });

        expect(
            whiteboard.drawBuffer
                .filter((event) => event.t === "setTextboxText")
                .map((event) => event.d)
        ).toEqual([
            [id, base64("ab")],
            ["tx1", base64("xy")],
        ]);
    });

    test("Imports a file with textboxes as one step after the open one", () => {
        addTextBoxAt(50, 60);
        page.sent.length = 0;

        whiteboard.loadJsonData([
            { t: "addTextBox", d: ["red", "yellow", 2, 5, 6, "tx1", false] },
            { t: "setTextboxText", d: ["tx1", base64("x")] },
            { t: "line", d: [1, 2, 3, 4], c: "red", th: 2 },
            { t: "setTextboxFontSize", d: ["tx1", 3] },
        ]);
        runAnimationFrames();

        expect(page.sent.map((event) => event.drawId)).toEqual([1, 1, 1, 1]);
        expect(whiteboard.drawId).toBe(2);

        undo();

        expect(boxes()).toHaveLength(1);
        expect(boxes().attr("id")).not.toBe("tx1");
    });

    test("Starts with the first step again after the whiteboard was cleared", () => {
        type(addTextBoxAt(50, 60), "a");

        whiteboard.clearWhiteboard();
        page.sent.length = 0;
        type(addTextBoxAt(50, 60), "a");

        expect(page.sentDrawings().map((event) => [event.t, event.drawId])).toEqual([
            ["addTextBox", 0],
            ["setTextboxText", 1],
        ]);
    });
});

describe("switching the tool", () => {
    beforeEach(() => {
        open();
        page.remote({ t: "addTextBox", d: ["red", "yellow", 2, 50, 60, "tx1", false] });
    });

    function topLayer() {
        return $("#whiteboardContainer").children().last()[0];
    }

    test.each(["text", "stickynote"])(
        "%s brings the text layer to the front for editing",
        (tool) => {
            whiteboard.setTool(tool);

            expect(topLayer()).toBe(whiteboard.textContainer[0]);
            expect($("#tx1").hasClass("active")).toBe(true);
            expect($("#tx1 .textContent").attr("contenteditable")).toBe("true");
        }
    );

    test("A drawing tool brings the mouse layer back to the front and locks the textboxes", () => {
        whiteboard.setTool("text");

        whiteboard.setTool("pen");

        expect(topLayer()).toBe(whiteboard.mouseOverlay[0]);
        expect($("#tx1").hasClass("active")).toBe(false);
        expect($("#tx1 .textContent").attr("contenteditable")).toBe("false");
    });

    test.each([
        ["pen", "none"],
        ["eraser", "none"],
        ["mouse", "default"],
        ["line", "crosshair"],
        ["rect", "crosshair"],
        ["circle", "crosshair"],
        ["recSelect", "crosshair"],
    ])("%s shows the mouse cursor as %s", (tool, cursor) => {
        whiteboard.setTool(tool);

        expect(whiteboard.tool).toBe(tool);
        expect(whiteboard.mouseOverlay[0].style.cursor).toBe(cursor);
    });
});

describe("placing an image", () => {
    function placement() {
        return whiteboard.mouseOverlay.find(".dragMe");
    }

    function buttonLabels() {
        return placement()
            .find("button")
            .toArray()
            .map((button) => button.textContent);
    }

    beforeEach(() => {
        open();
        whiteboard.setTool("pen");
    });

    test("Shows the image in a box with the choices where to put it", () => {
        whiteboard.addImgToCanvasByUrl("en", "/uploads/a.png");

        expect(placement()).toHaveLength(1);
        expect(placement().find("img").attr("src")).toBe("/uploads/a.png");
        expect(buttonLabels()).toEqual(["Draw to canvas", "Add to background", "X"]);
        expect(page.sentDrawings()).toEqual([]);
    });

    test("Puts the configured image address in front of the path of an uploaded image", () => {
        page.ConfigService.initFromServer(serverConfig({ imageURL: "https://images.example" }));

        whiteboard.addImgToCanvasByUrl("en", "/uploads/a.png");

        expect(placement().find("img").attr("src")).toBe("https://images.example/uploads/a.png");
    });

    test("Leaves other image addresses alone when an image address is configured", () => {
        page.ConfigService.initFromServer(serverConfig({ imageURL: "https://images.example" }));

        whiteboard.addImgToCanvasByUrl("en", "https://other.example/uploads/a.png");

        expect(placement().find("img").attr("src")).toBe("https://other.example/uploads/a.png");
    });

    test("Labels the choices in German", () => {
        whiteboard.addImgToCanvasByUrl("de", "/uploads/a.png");

        expect(buttonLabels()).toEqual(["Zeichnen", "Als Hintergrund", "X"]);
    });

    test("Lets the box be dragged, resized and rotated", () => {
        whiteboard.addImgToCanvasByUrl("en", "/uploads/a.png");

        expect(placement().draggable).toHaveBeenCalledTimes(1);
        expect(placement().resizable).toHaveBeenCalledTimes(1);
        const [rotation] = placement().rotatable.mock.calls[0];
        expect(rotation.handle[0]).toBe(placement().find(".rotationHandle")[0]);
    });

    test("Switches to the mouse tool and ignores drawing while the box is open", () => {
        whiteboard.addImgToCanvasByUrl("en", "/uploads/a.png");

        page.drag([10, 10], [50, 50]);

        expect(whiteboard.tool).toBe("mouse");
        expect(whiteboard.mouseOverlay[0].style.cursor).toBe("default");
        expect(page.sent).toEqual([]);
    });

    test("Draw to canvas paints the image at its place and size and sends it", () => {
        whiteboard.addImgToCanvasByUrl("en", "/uploads/a.png");
        placement().css({ width: "300px", height: "150px" });

        placement().find(".addToCanvasBtn").click();
        page.finishLoadingImages();

        expect(page.sentOf("addImgBG")).toEqual([
            expect.objectContaining({
                draw: "1",
                url: "/uploads/a.png",
                d: [300, 150, 200, 200, 0],
            }),
        ]);
        const [image, left, top, width, height] = ctx.drawImage.mock.calls[0];
        expect(image.getAttribute("src")).toBe("/uploads/a.png");
        expect([left, top, width, height]).toEqual([200, 200, 300, 150]);
        expect(whiteboard.imgContainer.find("img")).toHaveLength(0);
    });

    test("Add to background puts the image behind the canvas and sends it", () => {
        whiteboard.addImgToCanvasByUrl("en", "/uploads/a.png");
        placement().css({ width: "300px", height: "150px" });

        placement().find(".addToBackgroundBtn").click();
        page.finishLoadingImages();

        expect(page.sentOf("addImgBG")).toEqual([
            expect.objectContaining({
                draw: "0",
                url: "/uploads/a.png",
                d: [300, 150, 200, 200, 0],
            }),
        ]);
        const image = whiteboard.imgContainer.find("img");
        expect(image.attr("src")).toBe("/uploads/a.png");
        expect(image[0].style).toMatchObject({
            width: "300px",
            height: "150px",
            left: "200px",
            top: "200px",
        });
        expect(ctx.drawImage).not.toHaveBeenCalled();
    });

    test.each([".addToCanvasBtn", ".addToBackgroundBtn", ".xCanvasBtn"])(
        "%s closes the box and selects the previous tool again",
        (button) => {
            whiteboard.addImgToCanvasByUrl("en", "/uploads/a.png");

            placement().find(button).click();

            expect(placement()).toHaveLength(0);
            expect(whiteboard.imgDragActive).toBe(false);
            expect(whiteboard.tool).toBe("pen");
            expect(whiteboard.mouseOverlay[0].style.cursor).toBe("none");
        }
    );

    test("X adds no image", () => {
        whiteboard.addImgToCanvasByUrl("en", "/uploads/a.png");

        placement().find(".xCanvasBtn").click();
        page.finishLoadingImages();

        expect(page.sentDrawings()).toEqual([]);
        expect(ctx.drawImage).not.toHaveBeenCalled();
        expect(whiteboard.imgContainer.find("img")).toHaveLength(0);
    });

    test("Counts the image as one action for undo", () => {
        whiteboard.addImgToCanvasByUrl("en", "/uploads/a.png");
        placement().find(".addToBackgroundBtn").click();
        whiteboard.setTool("line");
        page.drag([10, 10], [50, 50]);

        whiteboard.undoWhiteboardClick();

        expect(whiteboard.drawBuffer.map((event) => event.t)).toEqual(["addImgBG"]);
    });

    test("Uses the place the box was dragged to and the angle it was rotated to", () => {
        whiteboard.addImgToCanvasByUrl("en", "/uploads/a.png");
        placement().css({ width: "300px", height: "150px" });
        const [drag] = placement().draggable.mock.calls[0];
        const [rotation] = placement().rotatable.mock.calls[0];

        // jQuery UI reports the position of a rotated box with an offset to its CSS position;
        // the offset at the start is added again while dragging
        drag.start.call(placement()[0], {}, { position: { left: 190, top: 195 } });
        const ui = { position: { left: 300, top: 250 } };
        drag.drag({}, ui);
        expect(ui.position).toEqual({ left: 310, top: 255 });
        drag.stop({}, ui);
        rotation.stop({}, { angle: { current: 0.7 } });
        placement().find(".addToBackgroundBtn").click();

        expect(page.sentOf("addImgBG")[0].d).toEqual([300, 150, 310, 255, 0.7]);
        expect(whiteboard.imgContainer.find("img")[0].style).toMatchObject({
            left: "310px",
            top: "255px",
            transform: "rotate(0.7rad)",
        });
    });

    test("Sends the place relative to the board when the view was moved", () => {
        whiteboard.viewCoords = { x: 50, y: 20 };
        whiteboard.addImgToCanvasByUrl("en", "/uploads/a.png");
        const [drag] = placement().draggable.mock.calls[0];

        drag.stop({}, { position: { left: 310, top: 255 } });
        placement().find(".addToBackgroundBtn").click();

        expect(page.sentOf("addImgBG")[0].d.slice(2, 4)).toEqual([260, 235]);
        // on the own screen the image stays where the box was
        expect(whiteboard.imgContainer.find("img")[0].style).toMatchObject({
            left: "310px",
            top: "255px",
        });
    });

    test("Keeps only the address of an image URL", () => {
        whiteboard.addImgToCanvasByUrl("en", 'a.png" onerror="alert(1)');

        const image = placement().find("img")[0];
        expect(image.getAttributeNames().sort()).toEqual(["src", "style"]);

        placement().find(".addToBackgroundBtn").click();
        expect(page.sentOf("addImgBG")[0].url).toBe(image.getAttribute("src"));
    });
});
