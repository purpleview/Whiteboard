const fs = require("fs");
const os = require("os");
const path = require("path");
const { getDefaultConfig } = require("./utils");

const originalArgv = process.argv;
const originalEnv = process.env;
let tempDir;

/**
 * Load the config module as on a server start.
 * @param {string[]} args command line arguments
 * @param {object} env additional environment variables
 * @returns {object} the config
 */
function loadConfig(args = [], env = {}) {
    process.argv = ["node", "server.js", ...args];
    process.env = { ...originalEnv, ...env };
    let config;
    jest.isolateModules(() => {
        config = require("./config");
    });
    return config;
}

function writeConfigFile(yaml) {
    const file = path.join(tempDir, "config.run.yml");
    fs.writeFileSync(file, yaml);
    return file;
}

beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "whiteboard-config-"));
});

afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

beforeEach(() => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
    process.argv = originalArgv;
    process.env = originalEnv;
    jest.restoreAllMocks();
});

test("Uses the default config without a config file", () => {
    expect(loadConfig()).toEqual(getDefaultConfig());
    expect(console.warn).not.toHaveBeenCalled();
});

test("Merges the file given with --config over the defaults", () => {
    const file = writeConfigFile(
        "backend:\n  accessToken: abc\nfrontend:\n  onWhiteboardLoad:\n    setReadOnly: true\n"
    );

    const config = loadConfig(["--config=" + file]);

    const expected = getDefaultConfig();
    expected.backend.accessToken = "abc";
    expected.frontend.onWhiteboardLoad.setReadOnly = true;
    expect(config).toEqual(expected);
});

test("Refuses to start with an invalid config file", () => {
    const file = writeConfigFile("backend:\n  accessToken: 5\n");

    expect(() => loadConfig(["--config=" + file])).toThrow("Config is not valid");
    // the reason is logged for the administrator
    const [[errors]] = console.warn.mock.calls;
    expect(errors[0].dataPath).toBe(".backend.accessToken");
});

describe("deprecated settings", () => {
    test("Takes the access token from the environment and warns", () => {
        const config = loadConfig([], { accesstoken: "from-env" });

        expect(config.backend.accessToken).toBe("from-env");
        expect(console.warn).toHaveBeenCalledTimes(1);
        expect(console.warn.mock.calls[0][1]).toContain(
            "Setting config values (accesstoken) from the environment is deprecated"
        );
    });

    test("Enables WebDAV from the environment and warns", () => {
        const config = loadConfig([], { webdav: "true" });

        expect(config.backend.enableWebdav).toBe(true);
        expect(console.warn.mock.calls[0][1]).toContain("(webdav) from the environment");
    });

    test("Takes the access token from the command line and warns", () => {
        const config = loadConfig(["--accesstoken=from-cli"]);

        expect(config.backend.accessToken).toBe("from-cli");
        expect(console.warn).toHaveBeenCalledTimes(1);
        expect(console.warn.mock.calls[0][1]).toContain(
            "Setting config values (accesstoken) from the CLI is deprecated"
        );
    });

    test("Enables WebDAV from the command line and warns", () => {
        const config = loadConfig(["--webdav=true"]);

        expect(config.backend.enableWebdav).toBe(true);
        expect(console.warn.mock.calls[0][1]).toContain("(webdav) from the CLI");
    });

    // EN-3893: the setting was written to the backend section, which the schema rejects
    test("Hides the smallest screen indicator from the environment and warns", () => {
        const config = loadConfig([], { disablesmallestscreen: "true" });

        expect(config.frontend.showSmallestScreenIndicator).toBe(false);
        expect(config.backend).not.toHaveProperty("showSmallestScreenIndicator");
        expect(console.warn).toHaveBeenCalledTimes(1);
        expect(console.warn.mock.calls[0][1]).toContain(
            "(disablesmallestscreen) from the environment"
        );
    });

    test("Hides the smallest screen indicator from the command line and warns", () => {
        const config = loadConfig(["--disablesmallestscreen=true"]);

        expect(config.frontend.showSmallestScreenIndicator).toBe(false);
        expect(console.warn).toHaveBeenCalledTimes(1);
        expect(console.warn.mock.calls[0][1]).toContain("(disablesmallestscreen) from the CLI");
    });

    test("Shows the smallest screen indicator by default", () => {
        expect(loadConfig().frontend.showSmallestScreenIndicator).toBe(true);
    });

    test("Lets the command line win over the environment", () => {
        const config = loadConfig(["--accesstoken=from-cli"], { accesstoken: "from-env" });

        expect(config.backend.accessToken).toBe("from-cli");
    });
});

test("Prints the config on a real server start", () => {
    jest.spyOn(console, "info").mockImplementation(() => {});

    // Jest marks its workers with this variable; without it the module runs as in production
    loadConfig([], { JEST_WORKER_ID: "" });

    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.info.mock.calls[0][0]).toContain("whiteboardInfoBroadcastFreq");
});

test("Does not print the config in tests", () => {
    jest.spyOn(console, "info").mockImplementation(() => {});

    loadConfig();

    expect(console.info).not.toHaveBeenCalled();
});
