import { serverConfig } from "../../../test/dom";

let ConfigService;
let ThrottlingService;
let Point;

const START = Date.UTC(2026, 0, 1);

beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(START);
    jest.spyOn(console, "log").mockImplementation(() => {});
    // the service is a singleton that remembers the last event; start each test with a new one
    jest.isolateModules(() => {
        ConfigService = require("./ConfigService").default;
        ThrottlingService = require("./ThrottlingService").default;
        Point = require("../classes/Point").default;
    });
    // at most one event per 100 ms, and only after moving more than 5 px
    const config = serverConfig();
    config.common.performance.pointerEventsThrottling = [
        { fromUserCount: 0, minDistDelta: 5, maxFreq: 10 },
    ];
    ConfigService.initFromServer(config);
    ConfigService.refreshUserCountDependant(1);
});

afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

test("Lets the first event through and remembers it", () => {
    const onSuccess = jest.fn();
    const position = new Point(10, 10);

    ThrottlingService.throttle(position, onSuccess);

    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(ThrottlingService.lastPointPosition).toBe(position);
    expect(ThrottlingService.lastSuccessTime).toBe(START);
});

test("Drops an event that follows too fast", () => {
    const onSuccess = jest.fn();
    ThrottlingService.throttle(new Point(10, 10), jest.fn());

    jest.setSystemTime(START + 100);
    ThrottlingService.throttle(new Point(100, 100), onSuccess);

    expect(onSuccess).not.toHaveBeenCalled();
});

test("Drops an event that moved too little", () => {
    const onSuccess = jest.fn();
    ThrottlingService.throttle(new Point(10, 10), jest.fn());

    jest.setSystemTime(START + 1000);
    ThrottlingService.throttle(new Point(13, 14), onSuccess);

    expect(onSuccess).not.toHaveBeenCalled();
});

test("Lets an event through that is late and far enough", () => {
    const onSuccess = jest.fn();
    ThrottlingService.throttle(new Point(10, 10), jest.fn());

    jest.setSystemTime(START + 101);
    ThrottlingService.throttle(new Point(13, 14.1), onSuccess);

    expect(onSuccess).toHaveBeenCalledTimes(1);
});

test("Measures from the last event that went through, not from dropped ones", () => {
    const onSuccess = jest.fn();
    ThrottlingService.throttle(new Point(10, 10), jest.fn());
    jest.setSystemTime(START + 200);
    // dropped: only 3 px away
    ThrottlingService.throttle(new Point(13, 10), jest.fn());

    jest.setSystemTime(START + 400);
    // 6 px from the first position, but only 3 px from the dropped one
    ThrottlingService.throttle(new Point(16, 10), onSuccess);

    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(ThrottlingService.lastSuccessTime).toBe(START + 400);
});
