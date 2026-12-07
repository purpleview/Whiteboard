import { serverConfig } from "../../../test/dom";

let ConfigService;

beforeEach(() => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    // the service is a singleton that keeps the config; start each test with a new one
    jest.isolateModules(() => {
        ConfigService = require("./ConfigService").default;
    });
});

afterEach(() => {
    jest.restoreAllMocks();
});

test("Is read-only and shows no info until the server sent the config", () => {
    expect(ConfigService.isReadOnly).toBe(true);
    expect(ConfigService.readOnlyOnWhiteboardLoad).toBe(false);
    expect(ConfigService.displayInfoOnWhiteboardLoad).toBe(false);
    expect(ConfigService.correspondingReadOnlyWid).toBe("");
    expect(ConfigService.imageDownloadFormat).toBe("png");
    expect(ConfigService.imageURL).toBe("");
    expect(ConfigService.backgroundGridImage).toBe("bg_grid.png");
    expect(ConfigService.drawBackgroundGrid).toBe(false);
    expect(ConfigService.showSmallestScreenIndicator).toBe(true);
    expect(ConfigService.refreshInfoInterval).toBe(1000);
    expect(ConfigService.pointerEventsThrottling).toEqual({ minDistDelta: 0, minTimeDelta: 0 });
});

test("Takes the settings from the config of the server", () => {
    const config = serverConfig(
        {
            onWhiteboardLoad: { setReadOnly: true, displayInfo: true },
            showSmallestScreenIndicator: false,
            imageDownloadFormat: "jpeg",
            imageURL: "https://images.example",
            drawBackgroundGrid: true,
            backgroundGridImage: "bg_dots.png",
        },
        { correspondingReadOnlyWid: "ro-123", isReadOnly: false }
    );

    ConfigService.initFromServer(config);

    expect(ConfigService.configFromServer).toBe(config);
    expect(ConfigService.readOnlyOnWhiteboardLoad).toBe(true);
    expect(ConfigService.displayInfoOnWhiteboardLoad).toBe(true);
    expect(ConfigService.showSmallestScreenIndicator).toBe(false);
    expect(ConfigService.imageDownloadFormat).toBe("jpeg");
    expect(ConfigService.imageURL).toBe("https://images.example");
    expect(ConfigService.drawBackgroundGrid).toBe(true);
    expect(ConfigService.backgroundGridImage).toBe("bg_dots.png");
    expect(ConfigService.correspondingReadOnlyWid).toBe("ro-123");
    expect(ConfigService.isReadOnly).toBe(false);
});

test("Marks a read-only whiteboard", () => {
    ConfigService.initFromServer(serverConfig({}, { isReadOnly: true }));

    expect(ConfigService.isReadOnly).toBe(true);
});

test("Turns the refresh frequency of the info into an interval in milliseconds", () => {
    const config = serverConfig();
    config.common.performance.refreshInfoFreq = 4;

    ConfigService.initFromServer(config);

    expect(ConfigService.refreshInfoInterval).toBe(250);
});

test("Picks the pointer throttling for the number of users", () => {
    const config = serverConfig();
    config.common.performance.pointerEventsThrottling = [
        { fromUserCount: 0, minDistDelta: 1, maxFreq: 50 },
        { fromUserCount: 10, minDistDelta: 5, maxFreq: 10 },
    ];
    ConfigService.initFromServer(config);

    ConfigService.refreshUserCountDependant(3);
    expect(ConfigService.pointerEventsThrottling).toEqual({ minDistDelta: 1, minTimeDelta: 20 });

    ConfigService.refreshUserCountDependant(10);
    expect(ConfigService.pointerEventsThrottling).toEqual({ minDistDelta: 5, minTimeDelta: 100 });
});
