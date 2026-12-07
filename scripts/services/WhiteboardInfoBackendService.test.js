const ReadOnlyBackendService = require("./ReadOnlyBackendService");
const WhiteboardInfoBackendService = require("./WhiteboardInfoBackendService");

test("Clients lifetime same wid", () => {
    const wid = "1";
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(wid)).toBe(null);

    WhiteboardInfoBackendService.join("toto", wid, null);
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(wid)).toBe(1);

    WhiteboardInfoBackendService.join("tata", wid, null);
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(wid)).toBe(2);

    WhiteboardInfoBackendService.leave("tata", wid, null);
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(wid)).toBe(1);

    WhiteboardInfoBackendService.leave("toto", wid, null);
    // no more user on whiteboard
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(wid)).toBe(null);
});

test("Clients lifetime both wid and readonly wid", () => {
    const wid = "2";
    const readOnlyWid = ReadOnlyBackendService.getReadOnlyId(wid);
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(wid)).toBe(null);
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(readOnlyWid)).toBe(null);

    WhiteboardInfoBackendService.join("toto", wid, null);
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(wid)).toBe(1);
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(readOnlyWid)).toBe(1);

    WhiteboardInfoBackendService.join("tata", readOnlyWid, null);
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(wid)).toBe(2);
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(readOnlyWid)).toBe(2);

    WhiteboardInfoBackendService.leave("tata", readOnlyWid, null);
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(wid)).toBe(1);
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(readOnlyWid)).toBe(1);

    WhiteboardInfoBackendService.leave("toto", wid, null);
    // no more user on whiteboard
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(wid)).toBe(null);
    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(readOnlyWid)).toBe(null);
});

describe("info broadcast", () => {
    const config = require("../config/config");
    let emitted;

    // stands in for the socket.io server: records what is sent to which room
    const io = {
        sockets: {
            in: (room) => ({
                compress: () => ({
                    emit: (event, info) => emitted.push({ room, event, info }),
                }),
            }),
        },
    };

    function emittedTo(room) {
        return emitted.filter((entry) => entry.room === room).map((entry) => entry.info);
    }

    beforeAll(() => {
        jest.useFakeTimers();
        WhiteboardInfoBackendService.start(io);
    });

    afterAll(() => {
        jest.useRealTimers();
    });

    beforeEach(() => {
        emitted = [];
    });

    afterEach(() => {
        config.frontend.showSmallestScreenIndicator = true;
    });

    test("Sends the user count and the smallest screen to the board and its read-only board", () => {
        const wid = "info-broadcast";
        const readOnlyWid = ReadOnlyBackendService.getReadOnlyId(wid);
        WhiteboardInfoBackendService.join("anna", wid, { w: 800, h: 600 });
        WhiteboardInfoBackendService.join("ben", readOnlyWid, { w: 1024, h: 400 });

        jest.advanceTimersByTime(1000);

        const info = { nbConnectedUsers: 2, smallestScreenResolution: { w: 800, h: 400 } };
        expect(emittedTo(wid)).toEqual([info]);
        expect(emittedTo(readOnlyWid)).toEqual([info]);
        expect(emitted.every((entry) => entry.event === "whiteboardInfoUpdate")).toBe(true);
    });

    test("Sends the info again only after a change", () => {
        const wid = "info-change";
        WhiteboardInfoBackendService.join("anna", wid, { w: 800, h: 600 });
        jest.advanceTimersByTime(1000);
        emitted = [];

        jest.advanceTimersByTime(5000);
        expect(emittedTo(wid)).toEqual([]);

        WhiteboardInfoBackendService.setScreenResolution("anna", wid, { w: 640, h: 480 });
        jest.advanceTimersByTime(1000);
        expect(emittedTo(wid)).toEqual([
            { nbConnectedUsers: 1, smallestScreenResolution: { w: 640, h: 480 } },
        ]);
    });

    test("Assumes 1000 x 1000 for a client without a screen resolution", () => {
        const wid = "info-default-resolution";
        WhiteboardInfoBackendService.join("anna", wid, undefined);

        jest.advanceTimersByTime(1000);

        expect(emittedTo(wid)).toEqual([
            { nbConnectedUsers: 1, smallestScreenResolution: { w: 1000, h: 1000 } },
        ]);
    });

    test("Forgets the screen of a client that left", () => {
        const wid = "info-leave";
        WhiteboardInfoBackendService.join("anna", wid, { w: 800, h: 600 });
        WhiteboardInfoBackendService.join("ben", wid, { w: 320, h: 200 });

        WhiteboardInfoBackendService.leave("ben", wid);
        jest.advanceTimersByTime(1000);

        expect(emittedTo(wid)).toEqual([
            { nbConnectedUsers: 1, smallestScreenResolution: { w: 800, h: 600 } },
        ]);
    });

    test("Sends nothing for a board that everybody left", () => {
        const wid = "info-empty";
        WhiteboardInfoBackendService.join("anna", wid, { w: 800, h: 600 });
        WhiteboardInfoBackendService.leave("anna", wid);

        jest.advanceTimersByTime(1000);

        expect(emittedTo(wid)).toEqual([]);
    });

    test("Leaves out the smallest screen when its indicator is disabled", () => {
        const wid = "info-no-indicator";
        config.frontend.showSmallestScreenIndicator = false;
        WhiteboardInfoBackendService.join("anna", wid, { w: 800, h: 600 });

        jest.advanceTimersByTime(1000);

        expect(emittedTo(wid)).toEqual([{ nbConnectedUsers: 1 }]);
    });
});

test("Ignores a screen resolution for a board nobody joined", () => {
    WhiteboardInfoBackendService.setScreenResolution("anna", "info-unknown", { w: 1, h: 1 });

    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard("info-unknown")).toBe(null);
});

test("Ignores a client leaving a board nobody joined", () => {
    WhiteboardInfoBackendService.leave("anna", "info-unknown-leave");

    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard("info-unknown-leave")).toBe(null);
});

test("Counts a leaving client without an id", () => {
    const wid = "info-leave-without-id";
    WhiteboardInfoBackendService.join("anna", wid, null);
    WhiteboardInfoBackendService.join("ben", wid, null);

    WhiteboardInfoBackendService.leave(undefined, wid);

    expect(WhiteboardInfoBackendService.getNbClientOnWhiteboard(wid)).toBe(1);
});
