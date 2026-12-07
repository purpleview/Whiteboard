/**
 * @jest-environment jsdom
 */
import { $, setElementRect } from "../../../test/dom";
import Point from "./Point";

afterEach(() => {
    document.body.innerHTML = "";
});

test("Holds its coordinates", () => {
    const point = new Point(3, 4);

    expect(point.x).toBe(3);
    expect(point.y).toBe(4);
});

test("Lets the coordinates be changed", () => {
    const point = new Point(3, 4);

    point.x = 30;
    point.y = 40;

    expect(point.x).toBe(30);
    expect(point.y).toBe(40);
});

test.each([
    [0, 0, true],
    [0, 1, false],
    [1, 0, false],
])("isZeroZero of (%d, %d) is %s", (x, y, expected) => {
    expect(new Point(x, y).isZeroZero).toBe(expected);
});

test("Computes the distance to another point", () => {
    expect(new Point(1, 1).distTo(new Point(4, 5))).toBe(5);
    expect(new Point(4, 5).distTo(new Point(1, 1))).toBe(5);
    expect(new Point(4, 5).distTo(new Point(4, 5))).toBe(0);
});

describe("fromEvent", () => {
    test("Takes the position of a mouse event inside its target", () => {
        const point = Point.fromEvent({ offsetX: 12, offsetY: 34 });

        expect(point.x).toBeCloseTo(12, 10);
        expect(point.y).toBeCloseTo(34, 10);
    });

    test("Computes the position from the page position when the event has no offset", () => {
        document.body.innerHTML = '<div id="target"></div>';
        const target = document.getElementById("target");
        setElementRect(target, { left: 100, top: 50 });

        const point = Point.fromEvent({ pageX: 130, pageY: 90, target });

        expect(point.x).toBeCloseTo(30, 10);
        expect(point.y).toBeCloseTo(40, 10);
    });

    test("Takes the first touch of a touch event relative to the mouse overlay", () => {
        document.body.innerHTML = '<div id="mouseOverlay"></div>';
        const overlay = document.getElementById("mouseOverlay");
        setElementRect(overlay, { left: 10, top: 20 });

        const point = Point.fromEvent({
            target: overlay,
            touches: [
                { clientX: 110, clientY: 220 },
                { clientX: 500, clientY: 500 },
            ],
        });

        expect(point.x).toBeCloseTo(100, 3);
        expect(point.y).toBeCloseTo(200, 3);
    });

    test("Remembers the position as the last known one", () => {
        const point = Point.fromEvent({ offsetX: 7, offsetY: 8 });

        expect(Point.lastKnownPos).toBe(point);
    });

    test("Returns the last known position for an event without a position, e.g. touchend", () => {
        document.body.innerHTML = '<div id="mouseOverlay"></div>';
        const last = Point.fromEvent({ offsetX: 55, offsetY: 66 });

        const point = Point.fromEvent({
            target: document.getElementById("mouseOverlay"),
            touches: [],
        });

        expect(point).toBe(last);
        expect(point.x).toBeCloseTo(55, 10);
    });

    test("Works with a jQuery event", () => {
        document.body.innerHTML = '<div id="target"></div>';
        let point;
        $("#target").on("mousedown", (e) => (point = Point.fromEvent(e)));

        $("#target").trigger($.Event("mousedown", { offsetX: 5, offsetY: 6 }));

        expect(point.x).toBeCloseTo(5, 10);
        expect(point.y).toBeCloseTo(6, 10);
    });
});
