const { getConfig, getDefaultConfig, deepMergeConfigs, isConfigValid } = require("./utils");

test("Load default config", () => {
    const defaultConfig = getDefaultConfig();
    expect(typeof defaultConfig).toBe("object");
});

test("Full config override", () => {
    const defaultConfig = getDefaultConfig();
    expect(deepMergeConfigs(defaultConfig, defaultConfig)).toEqual(defaultConfig);
});

test("Simple partial config override", () => {
    expect(deepMergeConfigs({ test: true }, { test: false }).test).toBe(false);
    expect(deepMergeConfigs({ test: false }, { test: true }).test).toBe(true);
});

test("Simple deep config override", () => {
    expect(deepMergeConfigs({ stage1: { stage2: true } }, { stage1: { stage2: false } })).toEqual({
        stage1: { stage2: false },
    });
});

test("Complex object config override", () => {
    expect(
        deepMergeConfigs({ stage1: { stage2: true, stage2b: true } }, { stage1: { stage2: false } })
    ).toEqual({
        stage1: { stage2: false, stage2b: true },
    });
});

test("Override default config", () => {
    const defaultConfig = getDefaultConfig();
    const overrideConfig1 = { frontend: { onWhiteboardLoad: { setReadOnly: true } } };

    expect(
        deepMergeConfigs(defaultConfig, overrideConfig1).frontend.onWhiteboardLoad.setReadOnly
    ).toBe(true);
});

test("Dumb config is not valid", () => {
    expect(isConfigValid({}, false)).toBe(false);
});

test("Default config is valid", () => {
    const defaultConfig = getDefaultConfig();
    expect(isConfigValid(defaultConfig)).toBe(true);
});

describe("isConfigValid", () => {
    beforeEach(() => {
        jest.spyOn(console, "warn").mockImplementation(() => {});
    });

    afterEach(() => {
        console.warn.mockRestore();
    });

    test("Logs the schema errors of an invalid config", () => {
        const config = getDefaultConfig();
        config.backend.accessToken = 5;

        expect(isConfigValid(config, true)).toBe(false);

        expect(console.warn).toHaveBeenCalledTimes(1);
        const [[errors]] = console.warn.mock.calls;
        expect(errors).toHaveLength(1);
        expect(errors[0].dataPath).toBe(".backend.accessToken");
    });

    test("Rejects unknown settings", () => {
        const config = getDefaultConfig();
        config.backend.unknownSetting = true;

        expect(isConfigValid(config, false)).toBe(false);
    });

    test("Requires a throttling entry that applies from the first user", () => {
        const config = getDefaultConfig();
        config.frontend.performance.pointerEventsThrottling = [
            { fromUserCount: 10, minDistDelta: 5, maxFreq: 10 },
        ];

        expect(isConfigValid(config, true)).toBe(false);

        expect(console.warn).toHaveBeenCalledTimes(1);
        expect(console.warn.mock.calls[0][0]).toContain("must have fromUserCount set to 0");
    });

    test("Counts a config without the throttling settings as invalid", () => {
        const config = getDefaultConfig();
        delete config.frontend.performance;

        expect(isConfigValid(config, false)).toBe(false);
    });

    test("Passes on an error that is not caused by missing settings", () => {
        const config = getDefaultConfig();
        config.frontend.performance.pointerEventsThrottling = {
            some() {
                throw new RangeError("unexpected");
            },
        };

        expect(() => isConfigValid(config, false)).toThrow(RangeError);
    });

    test("Logs nothing for an invalid config when warnings are off", () => {
        expect(isConfigValid({}, false)).toBe(false);

        expect(console.warn).not.toHaveBeenCalled();
    });

    test("Logs both the schema errors and the throttling hint for an empty config", () => {
        expect(isConfigValid({})).toBe(false);

        expect(console.warn).toHaveBeenCalledTimes(2);
    });
});

describe("getConfig", () => {
    test("Parses a YAML file", () => {
        const os = require("os");
        const fs = require("fs");
        const path = require("path");
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "whiteboard-yaml-"));
        const file = path.join(dir, "config.yml");
        fs.writeFileSync(file, "backend:\n  accessToken: abc\n  enableWebdav: true\n");

        try {
            expect(getConfig(file)).toEqual({
                backend: { accessToken: "abc", enableWebdav: true },
            });
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("deepMergeConfigs", () => {
    test("Replaces arrays instead of merging them", () => {
        expect(deepMergeConfigs({ list: [1, 2, 3] }, { list: [9] })).toEqual({ list: [9] });
    });

    test("Ignores settings the base config does not know", () => {
        expect(deepMergeConfigs({ known: 1 }, { unknown: 2 })).toEqual({ known: 1 });
    });

    test("Leaves both inputs unchanged", () => {
        const base = { stage1: { stage2: true } };
        const override = { stage1: { stage2: false } };

        deepMergeConfigs(base, override);

        expect(base).toEqual({ stage1: { stage2: true } });
        expect(override).toEqual({ stage1: { stage2: false } });
    });
});
