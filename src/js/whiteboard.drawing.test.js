/**
 * @jest-environment jsdom
 */
// Drawing with the mouse: pen, eraser, shapes, moving the view, selecting an area, own cursor
jest.mock("@fortawesome/fontawesome-svg-core", () => ({ dom: { i2svg: jest.fn() } }));
jest.mock("html2canvas", () => jest.fn());

import { $, cleanupDom, runAnimationFrames, setElementRect, setViewport } from "../../test/dom";
import { openWhiteboard, round, USERNAME } from "../../test/whiteboardHarness";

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

function pixels(value) {
    return Math.round(parseFloat(value) * 1000) / 1000;
}

function preview(shape) {
    const element = whiteboard.svgContainer.find(shape)[0];
    const attributes = {};
    for (const { name, value } of element.attributes) {
        attributes[name] = isNaN(value) ? value : pixels(value);
    }
    return attributes;
}

beforeEach(() => {
    jest.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
    cleanupDom();
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describe("loadWhiteboard", () => {
    test("Builds the layers of the whiteboard inside the container, the mouse layer on top", () => {
        open();

        const layers = $("#whiteboardContainer").children().toArray();
        expect(layers).toEqual([
            whiteboard.backgroundGrid[0],
            whiteboard.imgContainer[0],
            whiteboard.canvas,
            whiteboard.svgContainer[0],
            whiteboard.dropIndicator[0],
            whiteboard.cursorContainer[0],
            whiteboard.textContainer[0],
            whiteboard.mouseOverlay[0],
        ]);
        expect(whiteboard.canvas.id).toBe("whiteboardCanvas");
        expect(whiteboard.mouseOverlay[0].id).toBe("mouseOverlay");
        expect(whiteboard.textContainer.hasClass("textcontainer")).toBe(true);
    });

    test("Shows the configured background grid and hides the drop indicator", () => {
        open({ settings: { backgroundGridUrl: "./images/bg_dots.png" } });

        expect(whiteboard.backgroundGrid[0].style.backgroundImage).toContain("bg_dots.png");
        expect(whiteboard.dropIndicator[0].style.display).toBe("none");
    });

    test("Sizes the canvas to the window", () => {
        open({ viewport: { width: 640, height: 480 } });

        expect(whiteboard.canvas.width).toBe(640);
        expect(whiteboard.canvas.height).toBe(480);
    });

    test("Uses only the letters and digits of the user name", () => {
        open({ settings: { username: "QW5u+YQ/==" } });

        expect(whiteboard.settings.username).toBe("QW5uYQ");
    });

    test("Redraws the content in the new size after the window was resized", () => {
        open();
        page.remote({ t: "rect", d: [10, 20, 110, 220], c: "red", th: 2 });
        page.remote({ t: "addTextBox", d: ["black", "yellow", 2, 50, 60, "tx1", false] });
        ctx.rect.mockClear();

        setViewport(600, 400);
        window.dispatchEvent(new window.Event("resize"));
        runAnimationFrames();

        expect(whiteboard.canvas.width).toBe(600);
        expect(whiteboard.canvas.height).toBe(400);
        expect(ctx.rect).toHaveBeenCalledWith(10, 20, 100, 200);
        expect($(".textBox")).toHaveLength(1);
        expect(whiteboard.drawBuffer.map((event) => event.t)).toEqual(["rect", "addTextBox"]);
    });
});

describe("pen", () => {
    test("Draws a smoothed line along the mouse path and sends every segment", () => {
        open();
        whiteboard.setTool("pen");
        whiteboard.setDrawColor("red");
        whiteboard.setStrokeThickness(6);

        page.mouse("mousedown", 10, 10);
        expect(page.sentOf("pen")).toEqual([]);
        page.mouse("mousemove", 20, 10);
        page.mouse("mouseup", 30, 10);

        // every segment carries the two points before it and the one after it for smoothing
        const segments = page.sentOf("pen");
        expect(segments.map((segment) => round(segment.d))).toEqual([
            [10, 10, 10, 10, 10, 10, 20, 10],
            [10, 10, 10, 10, 20, 10, 30, 10],
        ]);
        expect(segments[0]).toMatchObject({
            c: "red",
            th: 6,
            wid: "board1",
            username: USERNAME,
            drawId: 0,
        });
        expect(ctx.strokes).toEqual([
            expect.objectContaining({ strokeStyle: "red", lineWidth: 6, lineCap: "round" }),
            expect.objectContaining({ strokeStyle: "red", lineWidth: 6, lineCap: "round" }),
        ]);
        // the canvas is one point behind: the second segment ends at the point before the last
        expect(ctx.lineTo).toHaveBeenLastCalledWith(near(20), near(10));
    });

    test("Splits a long segment into steps of about 5 px", () => {
        open();
        whiteboard.setTool("pen");
        page.mouse("mousedown", 10, 10);
        page.mouse("mousemove", 110, 10);
        ctx.lineTo.mockClear();

        page.mouse("mousemove", 210, 10);

        // from (10, 10) to (110, 10)
        expect(ctx.lineTo).toHaveBeenCalledTimes(20);
        expect(ctx.lineTo).toHaveBeenLastCalledWith(near(110), near(10));
    });

    test("Keeps the events of one stroke under one draw id and counts up for the next", () => {
        open();
        whiteboard.setTool("pen");

        page.drag([10, 10], [30, 10]);
        page.drag([50, 50], [70, 50]);

        expect(page.sentOf("pen").map((segment) => segment.drawId)).toEqual([0, 0, 1, 1]);
    });

    test("Draws nothing on a locked whiteboard", () => {
        open({ readOnly: true });
        whiteboard.setTool("pen");

        page.drag([10, 10], [30, 10]);

        expect(page.sent).toEqual([]);
        expect(ctx.stroke).not.toHaveBeenCalled();
        expect(whiteboard.drawBuffer).toEqual([]);
    });
});

describe("eraser", () => {
    test("Erases under the mouse with twice the thickness and sends every segment", () => {
        open();
        whiteboard.setTool("eraser");
        whiteboard.setStrokeThickness(5);

        page.mouse("mousedown", 40, 40);
        page.mouse("mousemove", 60, 40);

        const segments = page.sentOf("eraser");
        expect(segments.map((segment) => round(segment.d))).toEqual([
            [40, 40, 40, 40],
            [60, 40, 40, 40],
        ]);
        expect(segments[0].th).toBe(5);
        expect(ctx.strokes).toEqual([
            expect.objectContaining({ lineWidth: 10, globalCompositeOperation: "destination-out" }),
            expect.objectContaining({ lineWidth: 10, globalCompositeOperation: "destination-out" }),
        ]);
        expect(ctx.moveTo).toHaveBeenLastCalledWith(near(60), near(40));
        expect(ctx.lineTo).toHaveBeenLastCalledWith(near(40), near(40));
    });

    test("Paints normally again afterwards", () => {
        open();
        whiteboard.setTool("eraser");

        page.drag([40, 40], [60, 40]);

        expect(ctx.globalCompositeOperation).toBe("source-over");
    });

    test("Erases nothing while the mouse button is up", () => {
        open();
        whiteboard.setTool("eraser");

        page.mouse("mousemove", 60, 40);

        expect(page.sentOf("eraser")).toEqual([]);
        expect(ctx.stroke).not.toHaveBeenCalled();
    });
});

describe("line", () => {
    beforeEach(() => {
        open();
        whiteboard.setTool("line");
        whiteboard.setDrawColor("blue");
        whiteboard.setStrokeThickness(3);
    });

    test.each(["line", "rect", "circle"])(
        "Draws no %s when the button is released without having been pressed on the board",
        (tool) => {
            whiteboard.setTool(tool);
            page.drag([100, 100], [150, 150]);
            page.sent.length = 0;
            ctx.stroke.mockClear();

            page.mouse("mouseup", 300, 300);

            expect(page.sentDrawings()).toEqual([]);
            expect(ctx.stroke).not.toHaveBeenCalled();
            expect(whiteboard.drawId).toBe(1);
        }
    );

    test("Draws a line with a finger, whose release carries no position", () => {
        const touch = (type, touches) => {
            jest.advanceTimersByTime(100);
            $(whiteboard.mouseOverlay).trigger($.Event(type, { touches }));
            runAnimationFrames();
        };

        touch("touchstart", [{ clientX: 100, clientY: 100 }]);
        touch("touchmove", [{ clientX: 150, clientY: 120 }]);
        touch("touchend", []);

        expect(page.sentOf("line").map((event) => round(event.d))).toEqual([[150, 120, 100, 100]]);
        expect(whiteboard.drawId).toBe(1);
    });

    test("Shows a dashed preview from the start point to the mouse", () => {
        page.mouse("mousedown", 100, 100);
        expect(preview("line")).toMatchObject({ x1: 100, y1: 100, x2: 100, y2: 100 });

        page.mouse("mousemove", 180, 140);

        expect(preview("line")).toMatchObject({
            x1: 100,
            y1: 100,
            x2: 180,
            y2: 140,
            stroke: "gray",
            "stroke-dasharray": "5, 5",
        });
        expect(ctx.stroke).not.toHaveBeenCalled();
    });

    test("Draws and sends the line when the mouse button is released", () => {
        page.drag([100, 100], [180, 140]);

        expect(ctx.moveTo).toHaveBeenCalledWith(near(180), near(140));
        expect(ctx.lineTo).toHaveBeenCalledWith(near(100), near(100));
        expect(ctx.strokes).toEqual([
            expect.objectContaining({ strokeStyle: "blue", lineWidth: 3, lineCap: "round" }),
        ]);
        const [line] = page.sentOf("line");
        expect(round(line.d)).toEqual([180, 140, 100, 100]);
        expect(line).toMatchObject({ c: "blue", th: 3 });
        expect(whiteboard.svgContainer.find("line")).toHaveLength(0);
    });

    test.each([
        ["horizontal", [200, 110], [200.499, 100]],
        ["diagonal", [150, 40], [155.227, 44.773]],
        ["vertical", [95, 20], [100, 19.844]],
    ])("Snaps to a %s line while shift is held", (name, mouse, end) => {
        whiteboard.pressedKeys.shift = true;

        page.mouse("mousedown", 100, 100);
        page.mouse("mousemove", mouse[0], mouse[1]);
        expect(preview("line")).toMatchObject({ x2: end[0], y2: end[1] });
        page.mouse("mouseup", mouse[0], mouse[1]);

        // the snapped line is as long as the distance to the mouse
        expect(round(page.sentOf("line")[0].d)).toEqual([end[0], end[1], 100, 100]);
    });
});

describe("rectangle", () => {
    beforeEach(() => {
        open();
        whiteboard.setTool("rect");
        whiteboard.setDrawColor("green");
        whiteboard.setStrokeThickness(2);
    });

    test("Shows a dashed preview between the start point and the mouse", () => {
        page.mouse("mousedown", 100, 100);
        page.mouse("mousemove", 160, 130);

        expect(preview("rect")).toMatchObject({
            x: 100,
            y: 100,
            width: 60,
            height: 30,
            stroke: "gray",
        });
    });

    test("Keeps the preview under the mouse when dragging up and to the left", () => {
        page.mouse("mousedown", 100, 100);
        page.mouse("mousemove", 40, 70);

        expect(preview("rect")).toMatchObject({ x: 40, y: 70, width: 60, height: 30 });
    });

    test("Shows a square preview while shift is held", () => {
        whiteboard.pressedKeys.shift = true;

        page.mouse("mousedown", 100, 100);
        page.mouse("mousemove", 160, 130);
        expect(preview("rect")).toMatchObject({ x: 100, y: 100, width: 60, height: 60 });

        page.mouse("mousemove", 40, 70);
        expect(preview("rect")).toMatchObject({ x: 40, y: 40, width: 60, height: 60 });
    });

    test("Draws and sends the rectangle when the mouse button is released", () => {
        page.drag([100, 100], [160, 130]);

        expect(ctx.rect).toHaveBeenCalledWith(near(100), near(100), near(60), near(30));
        expect(ctx.strokes).toEqual([
            expect.objectContaining({ strokeStyle: "green", lineWidth: 2 }),
        ]);
        const [rect] = page.sentOf("rect");
        expect(round(rect.d)).toEqual([100, 100, 160, 130]);
        expect(rect).toMatchObject({ c: "green", th: 2 });
        expect(whiteboard.svgContainer.find("rect")).toHaveLength(0);
    });

    test.each([
        ["down", [160, 130], [160, 160]],
        ["up", [160, 70], [160, 40]],
    ])("Draws a square with shift when dragging %s", (name, mouse, corner) => {
        whiteboard.pressedKeys.shift = true;

        page.drag([100, 100], mouse);

        expect(round(page.sentOf("rect")[0].d)).toEqual([100, 100, corner[0], corner[1]]);
    });
});

describe("circle", () => {
    beforeEach(() => {
        open();
        whiteboard.setTool("circle");
    });

    test("Shows a dashed preview around the start point", () => {
        page.mouse("mousedown", 100, 100);
        page.mouse("mousemove", 130, 140);

        expect(preview("circle")).toMatchObject({ cx: 100, cy: 100, r: 50, stroke: "gray" });
    });

    test("Draws and sends the circle when the mouse button is released", () => {
        whiteboard.setDrawColor("orange");
        whiteboard.setStrokeThickness(7);

        page.drag([100, 100], [130, 140]);

        expect(ctx.arc).toHaveBeenCalledWith(near(100), near(100), near(50), 0, 2 * Math.PI, false);
        expect(ctx.strokes).toEqual([
            expect.objectContaining({ strokeStyle: "orange", lineWidth: 7 }),
        ]);
        const [circle] = page.sentOf("circle");
        expect(round(circle.d)).toEqual([100, 100, 50]);
        expect(circle).toMatchObject({ c: "orange", th: 7 });
        expect(whiteboard.svgContainer.find("circle")).toHaveLength(0);
    });
});

describe("moving the view with the hand tool", () => {
    beforeEach(() => {
        open();
        page.remote({ t: "rect", d: [10, 20, 110, 220], c: "red", th: 2 });
        page.remote({ t: "addTextBox", d: ["black", "yellow", 2, 50, 60, "tx1", false] });
        page.remote({ t: "addImgBG", draw: "0", url: "/a.png", d: [30, 40, 5, 6, 0] });
        whiteboard.setTool("hand");
        page.sent.length = 0;
    });

    test("Shifts the drawing, the textboxes, the images and the grid with the mouse", () => {
        page.mouse("mousedown", 100, 100);
        page.mouse("mousemove", 150, 120);

        expect(round([whiteboard.viewCoords.x, whiteboard.viewCoords.y])).toEqual([50, 20]);
        expect(ctx.rect).toHaveBeenLastCalledWith(near(60), near(40), near(100), near(200));
        expect(pixels($("#tx1")[0].style.left)).toBe(100);
        expect(pixels($("#tx1")[0].style.top)).toBe(80);
        const image = whiteboard.imgContainer.find("img")[0];
        expect(pixels(image.style.left)).toBe(55);
        expect(pixels(image.style.top)).toBe(26);
        const [gridX, gridY] = whiteboard.backgroundGrid[0].style.backgroundPosition.split(" ");
        expect([pixels(gridX), pixels(gridY)]).toEqual([50, 20]);
    });

    test("Keeps moving from the last mouse position", () => {
        page.mouse("mousedown", 100, 100);
        page.mouse("mousemove", 150, 120);
        page.mouse("mousemove", 140, 100);

        expect(round([whiteboard.viewCoords.x, whiteboard.viewCoords.y])).toEqual([40, 0]);
        expect($(".textBox")).toHaveLength(1);
        expect(whiteboard.imgContainer.find("img")).toHaveLength(1);
    });

    test("Changes nothing for the other users", () => {
        page.drag([100, 100], [150, 120]);

        expect(page.sentDrawings()).toEqual([]);
        expect(whiteboard.drawBuffer.map((event) => event.t)).toEqual([
            "rect",
            "addTextBox",
            "addImgBG",
        ]);
    });

    test("Stops moving when the mouse button is released", () => {
        page.drag([100, 100], [150, 120]);

        page.mouse("mousemove", 300, 300);

        expect(round([whiteboard.viewCoords.x, whiteboard.viewCoords.y])).toEqual([50, 20]);
    });

    test("Sends later drawings relative to the board, not to the window", () => {
        page.drag([100, 100], [150, 120]);
        whiteboard.setTool("line");
        ctx.moveTo.mockClear();

        page.drag([60, 30], [160, 130]);

        expect(round(page.sentOf("line")[0].d)).toEqual([110, 110, 10, 10]);
        expect(ctx.moveTo).toHaveBeenCalledWith(near(160), near(130));
    });
});

describe("selecting an area", () => {
    function selection() {
        return whiteboard.mouseOverlay.find(".dragMe");
    }

    function selectedArea() {
        const { left, top, width, height } = selection()[0].style;
        return [left, top, width, height].map(pixels);
    }

    beforeEach(() => {
        open();
        whiteboard.setTool("recSelect");
    });

    test("Shows a dashed preview while dragging", () => {
        page.mouse("mousedown", 100, 100);
        page.mouse("mousemove", 150, 130);

        expect(preview("rect")).toMatchObject({ x: 100, y: 100, width: 50, height: 30 });
    });

    test("Lifts a copy of the area into a movable box and covers the original", () => {
        page.drag([100, 100], [200, 160]);

        expect(selectedArea()).toEqual([100, 100, 100, 60]);
        const cover = whiteboard.mouseOverlay.find(".dragOutOverlay")[0];
        const { left, top, width, height } = cover.style;
        expect([left, top, width, height].map(pixels)).toEqual([100, 100, 100, 60]);
        expect(cover.style.background).toBe("white");
        const copy = selection().find("canvas")[0];
        expect(copy.contextStub.drawImage).toHaveBeenCalledWith(
            whiteboard.canvas,
            near(100),
            near(100),
            near(100),
            near(60),
            0,
            0,
            near(100),
            near(60)
        );
        expect(selection().draggable).toHaveBeenCalled();
        expect(whiteboard.imgDragActive).toBe(true);
        expect(whiteboard.svgContainer.find("rect")).toHaveLength(0);
        expect(page.sentDrawings()).toEqual([]);
    });

    test("Selects the same area when dragging from the bottom right to the top left", () => {
        page.drag([200, 160], [100, 100]);

        expect(selectedArea()).toEqual([100, 100, 100, 60]);
    });

    test("Selects a square while shift is held", () => {
        whiteboard.pressedKeys.shift = true;

        page.drag([100, 100], [200, 160]);

        expect(selectedArea()).toEqual([100, 100, 100, 100]);
    });

    test("Ignores the mouse on the board while an area is lifted", () => {
        page.drag([100, 100], [200, 160]);

        page.drag([300, 300], [400, 400]);

        expect(selection()).toHaveLength(1);
        expect(selectedArea()).toEqual([100, 100, 100, 60]);
    });

    test("x puts the area back and changes nothing", () => {
        page.drag([100, 100], [200, 160]);

        selection().find(".xCanvasBtn").click();

        expect(selection()).toHaveLength(0);
        expect(whiteboard.mouseOverlay.find(".dragOutOverlay")).toHaveLength(0);
        expect(whiteboard.imgDragActive).toBe(false);
        expect(whiteboard.mouseOverlay[0].style.cursor).toBe("crosshair");
        expect(page.sentDrawings()).toEqual([]);
    });

    test("Drop moves the area to where the box was dragged and sends the move", () => {
        page.drag([100, 100], [200, 160]);
        // the user dragged the box there
        setElementRect(selection()[0], { left: 300, top: 150 });

        selection().find(".addToCanvasBtn").click();

        expect(round(page.sentOf("recSelect")[0].d)).toEqual([100, 100, 300, 150, 100, 60]);
        // cut out at the old place ...
        expect(ctx.rect).toHaveBeenCalledWith(near(100), near(100), near(100), near(60));
        expect(ctx.fills).toEqual([
            expect.objectContaining({ globalCompositeOperation: "destination-out" }),
        ]);
        // ... and painted at the new one
        const [movedContent, left, top] = ctx.drawImage.mock.calls[0];
        expect(movedContent.contextStub.drawImage).toHaveBeenCalledWith(
            whiteboard.canvas,
            near(100),
            near(100),
            near(100),
            near(60),
            0,
            0,
            near(100),
            near(60)
        );
        expect([left, top]).toEqual([300, 150]);
        expect(ctx.globalCompositeOperation).toBe("source-over");
        expect(selection()).toHaveLength(0);
        expect(whiteboard.mouseOverlay.find(".dragOutOverlay")).toHaveLength(0);
        expect(whiteboard.imgDragActive).toBe(false);
    });

    test("The delete key erases the selected area and sends that", () => {
        page.drag([100, 100], [200, 160]);
        setElementRect(whiteboard.mouseOverlay.find(".dragOutOverlay")[0], { left: 100, top: 100 });

        whiteboard.delKeyAction();

        expect(page.sentOf("eraseRec").map((event) => event.d)).toEqual([[100, 100, 100, 60]]);
        expect(ctx.rect).toHaveBeenCalledWith(100, 100, 100, 60);
        expect(ctx.fills).toEqual([
            expect.objectContaining({ globalCompositeOperation: "destination-out" }),
        ]);
        expect(selection()).toHaveLength(0);
        expect(whiteboard.imgDragActive).toBe(false);
    });

    test("The escape key puts the area back", () => {
        page.drag([100, 100], [200, 160]);

        whiteboard.escKeyAction();

        expect(selection()).toHaveLength(0);
        expect(whiteboard.imgDragActive).toBe(false);
        expect(page.sentDrawings()).toEqual([]);
    });

    test("Switching the tool puts the area back", () => {
        page.drag([100, 100], [200, 160]);

        whiteboard.setTool("pen");

        expect(selection()).toHaveLength(0);
        expect(whiteboard.imgDragActive).toBe(false);
    });
});

describe("escape key", () => {
    test("Removes a preview that was left behind", () => {
        open();
        whiteboard.setTool("line");
        page.mouse("mousedown", 100, 100);
        whiteboard.drawFlag = false;

        whiteboard.escKeyAction();

        expect(whiteboard.svgContainer.children()).toHaveLength(0);
    });

    test("Keeps the preview of a shape that is being drawn", () => {
        open();
        whiteboard.setTool("line");
        page.mouse("mousedown", 100, 100);

        whiteboard.escKeyAction();

        expect(whiteboard.svgContainer.find("line")).toHaveLength(1);
    });
});

describe("own cursor", () => {
    function ownCursor() {
        return whiteboard.cursorContainer.find("#ownCursor");
    }

    test("Shows the pen as a dot in the draw color and thickness", () => {
        open();
        whiteboard.setTool("pen");
        whiteboard.setDrawColor("red");
        whiteboard.setStrokeThickness(6);

        page.mouse("mouseover", 10, 10);

        expect(ownCursor()).toHaveLength(1);
        expect(ownCursor()[0].style.background).toBe("red");
        expect(ownCursor()[0].style.width).toBe("6px");
        expect(ownCursor()[0].style.height).toBe("6px");
    });

    test("Shows the eraser as a circle of the erased width", () => {
        open();
        whiteboard.setTool("eraser");
        whiteboard.setStrokeThickness(6);

        page.mouse("mouseover", 10, 10);

        expect(ownCursor()[0].style.width).toBe("12px");
        expect(ownCursor()[0].style.height).toBe("12px");
    });

    test.each(["mouse", "line", "rect", "circle", "recSelect", "hand"])(
        "Shows no own cursor for the tool %s",
        (tool) => {
            open();
            whiteboard.setTool(tool);

            page.mouse("mouseover", 10, 10);

            expect(ownCursor()).toHaveLength(0);
        }
    );

    test("Shows only one cursor when the mouse enters twice", () => {
        open();
        whiteboard.setTool("pen");

        page.mouse("mouseover", 10, 10);
        page.mouse("mouseover", 10, 10);

        expect(ownCursor()).toHaveLength(1);
    });

    test("Centers the pen cursor on the mouse", () => {
        open();
        whiteboard.setTool("pen");
        whiteboard.setStrokeThickness(6);
        page.mouse("mouseover", 10, 10);

        page.mouse("mousemove", 100, 50);

        expect(pixels(ownCursor()[0].style.left)).toBe(97);
        expect(pixels(ownCursor()[0].style.top)).toBe(47);
    });

    test("Centers the eraser cursor on the mouse", () => {
        open();
        whiteboard.setTool("eraser");
        whiteboard.setStrokeThickness(6);
        page.mouse("mouseover", 10, 10);

        page.mouse("mousemove", 100, 50);

        expect(pixels(ownCursor()[0].style.left)).toBe(94);
        expect(pixels(ownCursor()[0].style.top)).toBe(44);
    });

    test("Disappears when the mouse leaves the board", () => {
        open();
        whiteboard.setTool("pen");
        page.mouse("mouseover", 10, 10);

        page.mouse("mouseout", 10, 10);

        expect(ownCursor()).toHaveLength(0);
    });

    test("Is not shown on a locked whiteboard", () => {
        open({ readOnly: true });
        whiteboard.setTool("pen");

        page.mouse("mouseover", 10, 10);

        expect(ownCursor()).toHaveLength(0);
    });

    test("redrawMouseCursor shows the new color and thickness at the same place", () => {
        open();
        whiteboard.setTool("pen");
        page.mouse("mouseover", 10, 10);
        page.mouse("mousemove", 100, 50);

        whiteboard.setDrawColor("blue");
        whiteboard.setStrokeThickness(10);
        whiteboard.redrawMouseCursor();
        runAnimationFrames();

        expect(ownCursor()).toHaveLength(1);
        expect(ownCursor()[0].style.background).toBe("blue");
        expect(ownCursor()[0].style.width).toBe("10px");
        expect(pixels(ownCursor()[0].style.left)).toBe(95);
        expect(pixels(ownCursor()[0].style.top)).toBe(45);
    });
});

describe("mouse leaving the board", () => {
    test("Aborts the shape that is being drawn and tells the others", () => {
        open();
        whiteboard.setTool("rect");
        page.mouse("mousedown", 100, 100);
        page.mouse("mousemove", 150, 150);
        page.sent.length = 0;

        page.mouse("mouseout", 150, 150);

        expect(whiteboard.svgContainer.children()).toHaveLength(0);
        expect(whiteboard.drawFlag).toBe(false);
        expect(page.sent).toEqual([expect.objectContaining({ t: "cursor", event: "out" })]);
    });

    test.each(["line", "rect", "circle", "pen", "eraser", "recSelect"])(
        "Draws nothing with the tool %s when the button is released after coming back",
        (tool) => {
            open();
            whiteboard.setTool(tool);
            page.mouse("mousedown", 100, 100);
            page.mouse("mousemove", 150, 150);
            page.mouse("mouseout", 150, 150);
            page.mouse("mouseover", 160, 160);
            const drawn = page.sentDrawings().length;
            ctx.stroke.mockClear();

            page.mouse("mouseup", 200, 200);

            expect(page.sentDrawings()).toHaveLength(drawn);
            expect(ctx.stroke).not.toHaveBeenCalled();
            expect(whiteboard.mouseOverlay.find(".dragMe")).toHaveLength(0);
        }
    );

    test("Counts what was drawn before the mouse left as a step of its own", () => {
        open();
        whiteboard.setTool("pen");
        page.mouse("mousedown", 100, 100);
        page.mouse("mousemove", 120, 100);
        page.mouse("mousemove", 140, 100);
        page.mouse("mousemove", 160, 100);
        page.mouse("mouseout", 160, 100);
        page.mouse("mouseover", 160, 100);
        const before = page.sentOf("pen").length;

        page.drag([300, 300], [340, 300]);

        const ids = page.sentOf("pen").map((event) => event.drawId);
        expect(before).toBeGreaterThan(0);
        expect(new Set(ids.slice(0, before))).toEqual(new Set([0]));
        expect(new Set(ids.slice(before))).toEqual(new Set([1]));
    });

    test("Is ignored while an area is lifted", () => {
        open();
        whiteboard.setTool("recSelect");
        page.drag([100, 100], [200, 160]);
        page.sent.length = 0;

        page.mouse("mouseout", 150, 150);
        page.mouse("mouseover", 150, 150);
        page.mouse("mousemove", 160, 150);

        expect(page.sent).toEqual([]);
    });

    test("Is ignored on a locked whiteboard", () => {
        open({ readOnly: true });

        page.mouse("mouseout", 150, 150);

        expect(page.sent).toEqual([]);
    });
});

describe("sending the mouse position", () => {
    test("Sends the position with the user name while the mouse moves", () => {
        open();

        page.mouse("mousemove", 120, 80);

        expect(page.sent).toHaveLength(1);
        expect(page.sent[0]).toMatchObject({
            t: "cursor",
            event: "move",
            username: USERNAME,
            wid: "board1",
        });
        expect(round(page.sent[0].d)).toEqual([120, 80]);
    });

    test("Sends the position relative to the board when the view was moved", () => {
        open();
        whiteboard.setTool("hand");
        page.drag([100, 100], [150, 120]);
        page.sent.length = 0;

        page.mouse("mousemove", 120, 80);

        expect(round(page.sent[0].d)).toEqual([70, 60]);
    });

    test("Skips positions that follow faster than the throttling allows", () => {
        open();

        page.mouse("mousemove", 120, 80);
        page.mouse("mousemove", 220, 180, { wait: 10 });
        page.mouse("mousemove", 320, 280, { wait: 100 });

        expect(page.sent.map((event) => round(event.d))).toEqual([
            [120, 80],
            [320, 280],
        ]);
    });

    test("Skips positions that hardly differ from the last one sent", () => {
        open();

        page.mouse("mousemove", 120, 80);
        page.mouse("mousemove", 120.5, 80.5);

        expect(page.sent).toHaveLength(1);
    });

    test("Ignores positions outside of the window", () => {
        open({ viewport: { width: 500, height: 400 } });

        page.mouse("mousemove", 500, 80);
        page.mouse("mousemove", 120, 400);

        expect(page.sent).toEqual([]);
    });

    test("Sends nothing on a locked whiteboard", () => {
        open({ readOnly: true });

        page.mouse("mousemove", 120, 80);

        expect(page.sent).toEqual([]);
    });

    test("Sends the position over the text layer with the text tool", () => {
        open();
        whiteboard.setTool("text");

        page.mouse("mousemove", 120, 80, { target: whiteboard.textContainer });

        expect(page.sent).toHaveLength(1);
        expect(page.sent[0]).toMatchObject({ t: "cursor", event: "move", username: USERNAME });
        expect(round(page.sent[0].d)).toEqual([120, 80]);
    });

    test("Sends no position from the text layer on a locked whiteboard", () => {
        open({ readOnly: true });

        page.mouse("mousemove", 120, 80, { target: whiteboard.textContainer });

        expect(page.sent).toEqual([]);
    });
});
