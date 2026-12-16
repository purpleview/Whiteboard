const originalArgv = process.argv;
const originalEnv = process.env;

/**
 * Run scripts/server.js as on `node scripts/server.js <args>` with both servers replaced.
 * @returns {{startFrontendDevServer: jest.Mock, startBackendServer: jest.Mock}}
 */
function runServer(args = [], env = {}) {
    process.argv = ["node", "server.js", ...args];
    process.env = { ...originalEnv, ...env };
    const mocks = { startFrontendDevServer: jest.fn(), startBackendServer: jest.fn() };
    jest.isolateModules(() => {
        jest.doMock("./server-frontend-dev", () => mocks.startFrontendDevServer);
        jest.doMock("./server-backend", () => mocks.startBackendServer);
        require("./server");
    });
    return mocks;
}

beforeEach(() => {
    jest.spyOn(console, "info").mockImplementation(() => {});
    delete originalEnv.PORT;
});

afterEach(() => {
    process.argv = originalArgv;
    process.env = originalEnv;
    jest.restoreAllMocks();
});

test("Starts only the backend on port 8080 by default", () => {
    const { startFrontendDevServer, startBackendServer } = runServer();

    expect(startBackendServer).toHaveBeenCalledTimes(1);
    expect(startBackendServer).toHaveBeenCalledWith(8080);
    expect(startFrontendDevServer).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalledWith("Starting server in production mode.");
});

test.each([[[]], [["--mode=production"]]])(
    "Does not load the dev server module in production mode (args %j)",
    (args) => {
        // the Docker image contains neither src/ nor the dev dependencies this module needs
        const loadDevServerModule = jest.fn(() => jest.fn());
        const startBackendServer = jest.fn();
        process.argv = ["node", "server.js", ...args];
        jest.isolateModules(() => {
            jest.doMock("./server-frontend-dev", loadDevServerModule);
            jest.doMock("./server-backend", () => startBackendServer);
            require("./server");
        });

        expect(loadDevServerModule).not.toHaveBeenCalled();
        expect(startBackendServer).toHaveBeenCalledTimes(1);
    }
);

test("Starts the backend on the port from the PORT variable in production mode", () => {
    const { startBackendServer } = runServer(["--mode=production"], { PORT: "9000" });

    expect(startBackendServer).toHaveBeenCalledWith("9000");
});

test("Starts the dev server on port 8080 and the backend behind it in development mode", () => {
    const { startFrontendDevServer, startBackendServer } = runServer(["--mode=development"], {
        PORT: "9000",
    });

    expect(startFrontendDevServer).toHaveBeenCalledWith(8080);
    // fixed port: the dev server proxies /api, /uploads and /ws-api to it
    expect(startBackendServer).toHaveBeenCalledWith(3000);
    expect(console.info).toHaveBeenCalledWith("Starting server in development mode.");
});

test("Refuses an unknown mode and starts nothing", () => {
    const mocks = { startFrontendDevServer: jest.fn(), startBackendServer: jest.fn() };
    process.argv = ["node", "server.js", "--mode=staging"];

    expect(() =>
        jest.isolateModules(() => {
            jest.doMock("./server-frontend-dev", () => mocks.startFrontendDevServer);
            jest.doMock("./server-backend", () => mocks.startBackendServer);
            require("./server");
        })
    ).toThrow("--mode can only be 'development' or 'production'");
    expect(mocks.startBackendServer).not.toHaveBeenCalled();
    expect(mocks.startFrontendDevServer).not.toHaveBeenCalled();
});
