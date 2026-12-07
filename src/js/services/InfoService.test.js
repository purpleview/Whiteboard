/**
 * @jest-environment jsdom
 */
import { $, serverConfig } from "../../../test/dom";

let ConfigService;
let InfoService;

beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, "log").mockImplementation(() => {});
    document.body.innerHTML =
        '<div id="whiteboardInfoContainer" class="displayNone"></div>' +
        '<button id="displayWhiteboardInfoBtn"></button>';
    // the service is a singleton that keeps counters; start each test with a new one
    jest.isolateModules(() => {
        ConfigService = require("./ConfigService").default;
        InfoService = require("./InfoService").default;
    });
    const config = serverConfig();
    config.common.performance.pointerEventsThrottling = [
        { fromUserCount: 0, minDistDelta: 1, maxFreq: 50 },
        { fromUserCount: 10, minDistDelta: 5, maxFreq: 10 },
    ];
    // 2 Hz: the info is refreshed every 500 ms
    config.common.performance.refreshInfoFreq = 2;
    ConfigService.initFromServer(config);
    console.log.mockClear();
});

afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    document.body.innerHTML = "";
});

function infoLogs() {
    return console.log.mock.calls.map(([message]) => message);
}

describe("updateInfoFromServer", () => {
    test("Knows nothing before the first update", () => {
        expect(InfoService.nbConnectedUsers).toBe(-1);
        expect(InfoService.smallestScreenResolution).toBeUndefined();
    });

    test("Takes the user count and the smallest screen", () => {
        InfoService.updateInfoFromServer({
            nbConnectedUsers: 3,
            smallestScreenResolution: { w: 800, h: 600 },
        });

        expect(InfoService.nbConnectedUsers).toBe(3);
        expect(InfoService.smallestScreenResolution).toEqual({ w: 800, h: 600 });
    });

    test("Keeps the smallest screen when an update has none", () => {
        InfoService.updateInfoFromServer({
            nbConnectedUsers: 3,
            smallestScreenResolution: { w: 800, h: 600 },
        });

        InfoService.updateInfoFromServer({ nbConnectedUsers: 4 });

        expect(InfoService.smallestScreenResolution).toEqual({ w: 800, h: 600 });
    });

    test("Adapts the pointer throttling to the new user count", () => {
        InfoService.updateInfoFromServer({ nbConnectedUsers: 2 });
        expect(ConfigService.pointerEventsThrottling).toEqual({
            minDistDelta: 1,
            minTimeDelta: 20,
        });

        InfoService.updateInfoFromServer({ nbConnectedUsers: 12 });
        expect(ConfigService.pointerEventsThrottling).toEqual({
            minDistDelta: 5,
            minTimeDelta: 100,
        });
    });

    test("Does not recompute the throttling while the user count stays the same", () => {
        InfoService.updateInfoFromServer({ nbConnectedUsers: 2 });
        const refresh = jest.spyOn(ConfigService, "refreshUserCountDependant");

        InfoService.updateInfoFromServer({ nbConnectedUsers: 2 });

        expect(refresh).not.toHaveBeenCalled();
    });
});

test("Counts sent and received messages", () => {
    InfoService.incrementNbMessagesSent();
    InfoService.incrementNbMessagesReceived();
    InfoService.incrementNbMessagesReceived();

    expect(InfoService.nbMessagesSent).toBe(1);
    expect(InfoService.nbMessagesReceived).toBe(2);
});

describe("refreshDisplayedInfo", () => {
    test("Logs the counters, the user count and the smallest screen", () => {
        InfoService.updateInfoFromServer({
            nbConnectedUsers: 3,
            smallestScreenResolution: { w: 800, h: 600 },
        });
        InfoService.incrementNbMessagesSent();

        InfoService.refreshDisplayedInfo();

        expect(infoLogs()).toEqual([
            "Info: messageReceived=0, messageSent=1, connectedUsers=3, smallestScreenResolution=(800, 600)",
        ]);
    });

    test("Logs an unknown smallest screen", () => {
        InfoService.refreshDisplayedInfo();

        expect(infoLogs()[0]).toContain("smallestScreenResolution=Unknown");
    });

    test("Logs at most once in 10 seconds", () => {
        InfoService.refreshDisplayedInfo();
        jest.advanceTimersByTime(9999);
        InfoService.refreshDisplayedInfo();
        expect(infoLogs()).toHaveLength(1);

        jest.advanceTimersByTime(1);
        InfoService.refreshDisplayedInfo();
        expect(infoLogs()).toHaveLength(2);
    });
});

describe("displaying the info", () => {
    test("Is hidden at first", () => {
        expect(InfoService.infoAreDisplayed).toBe(false);
        expect(InfoService.refreshInfoIntervalId).toBeUndefined();
    });

    test("displayInfo shows the container and marks the button", () => {
        InfoService.displayInfo();

        expect($("#whiteboardInfoContainer").hasClass("displayNone")).toBe(false);
        expect($("#displayWhiteboardInfoBtn").hasClass("active")).toBe(true);
        expect(InfoService.infoAreDisplayed).toBe(true);
    });

    test("displayInfo refreshes the info on the configured interval", () => {
        const refresh = jest.spyOn(InfoService, "refreshDisplayedInfo");

        InfoService.displayInfo();
        expect(refresh).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(1000);
        expect(refresh).toHaveBeenCalledTimes(3);
    });

    test("hideInfo hides the container and stops refreshing", () => {
        InfoService.displayInfo();
        const refresh = jest.spyOn(InfoService, "refreshDisplayedInfo");

        InfoService.hideInfo();
        jest.advanceTimersByTime(5000);

        expect($("#whiteboardInfoContainer").hasClass("displayNone")).toBe(true);
        expect($("#displayWhiteboardInfoBtn").hasClass("active")).toBe(false);
        expect(InfoService.infoAreDisplayed).toBe(false);
        expect(InfoService.refreshInfoIntervalId).toBeUndefined();
        expect(refresh).not.toHaveBeenCalled();
    });

    test("hideInfo does nothing wrong when the info was never shown", () => {
        InfoService.hideInfo();

        expect(InfoService.infoAreDisplayed).toBe(false);
        expect($("#whiteboardInfoContainer").hasClass("displayNone")).toBe(true);
    });

    test("toggleDisplayInfo switches between shown and hidden", () => {
        InfoService.toggleDisplayInfo();
        expect(InfoService.infoAreDisplayed).toBe(true);

        InfoService.toggleDisplayInfo();
        expect(InfoService.infoAreDisplayed).toBe(false);
    });
});
